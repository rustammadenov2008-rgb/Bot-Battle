// server.js
require('dotenv').config();

const express = require('express');
const path = require('path');
const crypto = require('crypto');

const grok = require('./providers/grok');
const gemini = require('./providers/gemini');
const claude = require('./providers/claude');

const PROVIDERS = { grok, gemini, claude };

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Простое хранение сессий спора в памяти процесса.
// Этого достаточно для локального запуска / демо;
// для продакшена с несколькими инстансами понадобится внешнее хранилище.
const sessions = new Map();

const LIMITS = {
  minRounds: 1,
  maxRounds: 12,
  minWords: 30,
  maxWords: 200,
};

function clampInt(value, fallback, min, max) {
  const n = parseInt(value, 10);
  if (Number.isNaN(n)) return fallback;
  return Math.min(Math.max(n, min), max);
}

// Собирает историю реплик в формате, понятном конкретной модели:
// её собственные прошлые реплики помечаются как 'assistant',
// реплики оппонента — как 'user'.
function buildMessagesForSpeaker(transcript, speaker) {
  const turns = transcript.filter((m) => m.speaker === 'A' || m.speaker === 'B');
  if (turns.length === 0) {
    return [{ role: 'user', content: 'Открой дискуссию своим первым тезисом по теме.' }];
  }
  return turns.map((m) => ({
    role: m.speaker === speaker ? 'assistant' : 'user',
    content: m.text,
  }));
}

function buildSystemPrompt({ personality, topic, opponentName, maxWords }) {
  return `${personality}

Тема дебатов: «${topic}».
Твой оппонент в этом споре: ${opponentName}.

Правила:
- Пиши только реплику для спора — без описания действий, без markdown, без преамбул вроде "Конечно, вот мой ответ".
- Не больше ${maxWords} слов.
- Не повторяй то, что уже говорил(а) ранее. Каждый раз добавляй новый аргумент или конкретно отвечай на последнюю реплику оппонента.
- Оставайся в характере описанной личности, но не уходи от темы спора.`;
}

function buildJudgePrompt(topic, nameA, nameB) {
  return `Ты — независимый судья дебатов. Оцени стенограмму спора по теме «${topic}» между участником A (${nameA}) и участником B (${nameB}).

Критерии оценки: логика аргументов, конкретность, умение отвечать на контраргументы оппонента, фактическая точность. Длина реплик сама по себе не плюс и не минус.

Сначала кратко, 3–5 предложений на русском языке, объясни своё решение.
Затем на отдельной строке выведи СТРОГО валидный JSON без markdown-разметки и без обратных кавычек, в точности такого вида:
{"winner":"A","score_a":7,"score_b":5}
("winner" может быть "A", "B" или "draw"; score_a и score_b — целые числа от 0 до 10)`;
}

function analyze(transcript, names) {
  const stats = {
    A: { name: names.A, words: 0, messages: 0, agreements: 0, objections: 0 },
    B: { name: names.B, words: 0, messages: 0, agreements: 0, objections: 0 },
  };
  const agreeRe = /(соглас|вы правы|ты прав|справедлив|fair point|you'?re right|good point|valid point)/i;
  const objectRe = /^\s*(нет[, ]|неправда|не соглас|однако|но[ ,]|wrong|i disagree|actually|that'?s not|это не так)/i;

  for (const m of transcript) {
    if (m.speaker !== 'A' && m.speaker !== 'B') continue;
    const words = m.text.trim().split(/\s+/).filter(Boolean).length;
    const s = stats[m.speaker];
    s.words += words;
    s.messages += 1;
    if (agreeRe.test(m.text)) s.agreements += 1;
    if (objectRe.test(m.text)) s.objections += 1;
  }
  return stats;
}

app.get('/api/health', (req, res) => {
  res.json({
    grok: !!process.env.GROK_API_KEY,
    gemini: !!process.env.GEMINI_API_KEY,
    claude: !!process.env.ANTHROPIC_API_KEY,
  });
});

app.post('/api/debate/start', (req, res) => {
  const { topic, rounds, maxWords, a, b, judge } = req.body || {};

  if (!topic || typeof topic !== 'string' || !topic.trim()) {
    return res.status(400).json({ error: 'Не задана тема спора.' });
  }
  if (!a?.provider || !b?.provider || !a?.name || !b?.name || !a?.personality || !b?.personality) {
    return res.status(400).json({ error: 'Не заданы участники спора (провайдер, имя, личность).' });
  }
  if (!PROVIDERS[a.provider] || !PROVIDERS[b.provider]) {
    return res.status(400).json({ error: 'Неизвестный провайдер модели для участника спора.' });
  }
  if (judge && judge.provider !== 'none' && !PROVIDERS[judge.provider]) {
    return res.status(400).json({ error: 'Неизвестный провайдер для судьи.' });
  }

  const id = crypto.randomUUID();
  sessions.set(id, {
    topic: topic.trim(),
    rounds: clampInt(rounds, 5, LIMITS.minRounds, LIMITS.maxRounds),
    maxWords: clampInt(maxWords, 90, LIMITS.minWords, LIMITS.maxWords),
    a,
    b,
    judge: judge || { provider: 'none' },
    transcript: [],
    turn: 0,
    finished: false,
    verdict: null,
    createdAt: Date.now(),
  });

  // Чистим старые сессии (старше часа), чтобы не копились в памяти.
  const HOUR = 60 * 60 * 1000;
  for (const [key, s] of sessions) {
    if (Date.now() - s.createdAt > HOUR) sessions.delete(key);
  }

  res.json({ sessionId: id, topic: topic.trim(), rounds: sessions.get(id).rounds });
});

app.get('/api/debate/:id/next', async (req, res) => {
  const session = sessions.get(req.params.id);
  if (!session) {
    return res.status(404).json({ error: 'Сессия не найдена. Перезапустите спор.' });
  }
  const names = { A: session.a.name, B: session.b.name };

  if (session.finished) {
    return res.json({ done: true, verdict: session.verdict, analytics: analyze(session.transcript, names) });
  }

  const totalTurns = session.rounds * 2;
  const hasJudge = session.judge && session.judge.provider !== 'none';

  try {
    if (session.turn < totalTurns) {
      const speaker = session.turn % 2 === 0 ? 'A' : 'B';
      const speakerCfg = speaker === 'A' ? session.a : session.b;
      const opponentCfg = speaker === 'A' ? session.b : session.a;

      const systemPrompt = buildSystemPrompt({
        personality: speakerCfg.personality,
        topic: session.topic,
        opponentName: opponentCfg.name,
        maxWords: session.maxWords,
      });
      const messages = buildMessagesForSpeaker(session.transcript, speaker);

      const text = await PROVIDERS[speakerCfg.provider].generate({
        systemPrompt,
        messages,
        maxTokens: Math.ceil(session.maxWords * 2.2),
      });

      const message = {
        speaker,
        name: speakerCfg.name,
        provider: speakerCfg.provider,
        text: text.trim(),
      };
      session.transcript.push(message);
      session.turn += 1;

      const isLastDebateTurn = session.turn >= totalTurns;
      if (isLastDebateTurn && !hasJudge) {
        session.finished = true;
      }

      return res.json({
        done: false,
        roundsDone: Math.ceil(session.turn / 2),
        totalRounds: session.rounds,
        message,
        analytics: analyze(session.transcript, names),
        awaitingVerdict: isLastDebateTurn && hasJudge,
      });
    }

    // Все раунды спора прошли — очередь судьи.
    if (hasJudge) {
      const transcriptText = session.transcript.map((m) => `${m.name}: ${m.text}`).join('\n');
      const judgeSystem = buildJudgePrompt(session.topic, session.a.name, session.b.name);

      const judgeText = await PROVIDERS[session.judge.provider].generate({
        systemPrompt: judgeSystem,
        messages: [{ role: 'user', content: transcriptText }],
        maxTokens: 500,
      });

      let parsed = null;
      const match = judgeText.match(/\{[^{}]*\}/);
      if (match) {
        try {
          parsed = JSON.parse(match[0]);
        } catch (e) {
          parsed = null;
        }
      }

      session.verdict = {
        raw: judgeText.replace(match ? match[0] : '', '').trim(),
        winner: parsed?.winner || 'unknown',
        scoreA: typeof parsed?.score_a === 'number' ? parsed.score_a : null,
        scoreB: typeof parsed?.score_b === 'number' ? parsed.score_b : null,
        judgeName: session.judge.name || session.judge.provider,
      };
    }

    session.finished = true;
    return res.json({ done: true, verdict: session.verdict, analytics: analyze(session.transcript, names) });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: err.message || 'Ошибка при обращении к модели.' });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`AI Debate Arena запущен: http://localhost:${PORT}`);
});
