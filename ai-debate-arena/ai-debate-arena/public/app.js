// public/app.js
(function () {
  const PROVIDER_LABEL = { grok: 'Grok', gemini: 'Gemini', claude: 'Claude' };

  const els = {
    healthBanner: document.getElementById('healthBanner'),
    setupCard: document.getElementById('setupCard'),
    startBtn: document.getElementById('startBtn'),
    errorBox: document.getElementById('errorBox'),

    topic: document.getElementById('topic'),
    rounds: document.getElementById('rounds'),
    maxWords: document.getElementById('maxWords'),
    speed: document.getElementById('speed'),

    aProvider: document.getElementById('aProvider'),
    aName: document.getElementById('aName'),
    aPersonality: document.getElementById('aPersonality'),
    bProvider: document.getElementById('bProvider'),
    bName: document.getElementById('bName'),
    bPersonality: document.getElementById('bPersonality'),
    judgeProvider: document.getElementById('judgeProvider'),

    scoreboard: document.getElementById('scoreboard'),
    scoreNameA: document.getElementById('scoreNameA'),
    scoreNameB: document.getElementById('scoreNameB'),
    roundTag: document.getElementById('roundTag'),
    topicLine: document.getElementById('topicLine'),
    meterWordsA: document.getElementById('meterWordsA'),
    meterWordsB: document.getElementById('meterWordsB'),

    chat: document.getElementById('chat'),

    analytics: document.getElementById('analytics'),
    thA: document.getElementById('thA'),
    thB: document.getElementById('thB'),
    statMsgA: document.getElementById('statMsgA'),
    statMsgB: document.getElementById('statMsgB'),
    statWordsA: document.getElementById('statWordsA'),
    statWordsB: document.getElementById('statWordsB'),
    statAvgA: document.getElementById('statAvgA'),
    statAvgB: document.getElementById('statAvgB'),
    statAgreeA: document.getElementById('statAgreeA'),
    statAgreeB: document.getElementById('statAgreeB'),
    statObjA: document.getElementById('statObjA'),
    statObjB: document.getElementById('statObjB'),

    verdict: document.getElementById('verdict'),
    stamp: document.getElementById('stamp'),
    scoreA: document.getElementById('scoreA'),
    scoreB: document.getElementById('scoreB'),
    scoreLabelA: document.getElementById('scoreLabelA'),
    scoreLabelB: document.getElementById('scoreLabelB'),
    reasoning: document.getElementById('reasoning'),
    judgeBy: document.getElementById('judgeBy'),

    controlsRow: document.getElementById('controlsRow'),
    stopBtn: document.getElementById('stopBtn'),
    resetBtn: document.getElementById('resetBtn'),
  };

  let sessionId = null;
  let timerHandle = null;
  let stopped = false;

  function showError(msg) {
    els.errorBox.textContent = msg;
    els.errorBox.classList.add('show');
  }
  function clearError() {
    els.errorBox.classList.remove('show');
    els.errorBox.textContent = '';
  }

  async function loadHealth() {
    try {
      const res = await fetch('/api/health');
      const data = await res.json();
      const missing = Object.entries(data).filter(([, ok]) => !ok).map(([k]) => PROVIDER_LABEL[k]);
      if (missing.length) {
        els.healthBanner.textContent =
          `⚠ Не найден ключ API для: ${missing.join(', ')}. Эти модели недоступны, пока вы не впишете ключ в файл .env (см. README).`;
        els.healthBanner.classList.add('show');
      }
    } catch (e) {
      // если сервер недоступен, форма всё равно покажет ошибку при старте
    }
  }

  function renderThinking(name) {
    const div = document.createElement('div');
    div.className = 'thinking';
    div.id = 'thinkingNode';
    div.innerHTML = `${escapeHtml(name)} формулирует ответ<span class="dots"></span>`;
    els.chat.appendChild(div);
    els.chat.scrollTop = els.chat.scrollHeight;
  }
  function clearThinking() {
    const node = document.getElementById('thinkingNode');
    if (node) node.remove();
  }

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  function renderMessage(message) {
    const bubble = document.createElement('div');
    bubble.className = `bubble ${message.speaker.toLowerCase()}`;
    const words = message.text.trim().split(/\s+/).filter(Boolean).length;
    bubble.innerHTML = `
      <div class="who"><span>${escapeHtml(message.name)} · ${PROVIDER_LABEL[message.provider] || message.provider}</span><span>${words} слов</span></div>
      <div class="text">${escapeHtml(message.text)}</div>
    `;
    els.chat.appendChild(bubble);
    els.chat.scrollTop = els.chat.scrollHeight;
  }

  function updateScoreboard(roundsDone, totalRounds, analytics) {
    els.roundTag.textContent = `РАУНД ${roundsDone || 0}/${totalRounds}`;
    const totalWords = (analytics.A.words || 0) + (analytics.B.words || 0);
    const pctA = totalWords ? Math.round((analytics.A.words / totalWords) * 100) : 50;
    els.meterWordsA.style.width = pctA + '%';
    els.meterWordsB.style.width = (100 - pctA) + '%';
  }

  function updateAnalytics(analytics) {
    els.analytics.classList.add('show');
    els.thA.textContent = analytics.A.name;
    els.thB.textContent = analytics.B.name;
    els.statMsgA.textContent = analytics.A.messages;
    els.statMsgB.textContent = analytics.B.messages;
    els.statWordsA.textContent = analytics.A.words;
    els.statWordsB.textContent = analytics.B.words;
    els.statAvgA.textContent = analytics.A.messages ? Math.round(analytics.A.words / analytics.A.messages) : 0;
    els.statAvgB.textContent = analytics.B.messages ? Math.round(analytics.B.words / analytics.B.messages) : 0;
    els.statAgreeA.textContent = analytics.A.agreements;
    els.statAgreeB.textContent = analytics.B.agreements;
    els.statObjA.textContent = analytics.A.objections;
    els.statObjB.textContent = analytics.B.objections;
  }

  function renderVerdict(verdict, nameA, nameB) {
    els.verdict.classList.add('show');
    els.stamp.classList.remove('a', 'b');

    if (verdict && verdict.winner === 'A') {
      els.stamp.textContent = `Победа: ${nameA}`;
      els.stamp.classList.add('a');
    } else if (verdict && verdict.winner === 'B') {
      els.stamp.textContent = `Победа: ${nameB}`;
      els.stamp.classList.add('b');
    } else if (verdict) {
      els.stamp.textContent = 'Ничья / спор не завершён явно';
    } else {
      els.stamp.textContent = 'Спор окончен';
    }

    els.scoreLabelA.textContent = nameA;
    els.scoreLabelB.textContent = nameB;
    els.scoreA.textContent = verdict && verdict.scoreA != null ? verdict.scoreA : '—';
    els.scoreB.textContent = verdict && verdict.scoreB != null ? verdict.scoreB : '—';
    els.reasoning.textContent = (verdict && verdict.raw) || (verdict ? '' : 'Судья не был назначен для этого спора.');
    els.judgeBy.textContent = verdict ? `Решение вынес: ${verdict.judgeName}` : '';
  }

  function setRunningUI(running) {
    els.startBtn.disabled = running;
    els.controlsRow.style.display = running ? 'flex' : 'none';
  }

  async function step() {
    if (stopped) return;
    try {
      const res = await fetch(`/api/debate/${sessionId}/next`);
      const data = await res.json();
      clearThinking();

      if (!res.ok) {
        showError(data.error || 'Ошибка при обращении к модели.');
        setRunningUI(false);
        return;
      }

      if (data.message) {
        renderMessage(data.message);
        updateScoreboard(data.roundsDone, data.totalRounds, data.analytics);
        updateAnalytics(data.analytics);
      }

      if (data.done) {
        renderVerdict(data.verdict, els.scoreNameA.textContent, els.scoreNameB.textContent);
        setRunningUI(false);
        return;
      }

      const delay = parseInt(els.speed.value, 10) || 1500;
      const nextSpeakerName = data.awaitingVerdict
        ? 'Судья'
        : (data.message && data.message.speaker === 'A' ? els.scoreNameB.textContent : els.scoreNameA.textContent);

      timerHandle = setTimeout(() => {
        renderThinking(nextSpeakerName);
        timerHandle = setTimeout(step, 400);
      }, delay);
    } catch (e) {
      showError('Не удалось связаться с сервером: ' + e.message);
      setRunningUI(false);
    }
  }

  els.startBtn.addEventListener('click', async () => {
    clearError();

    const payload = {
      topic: els.topic.value.trim(),
      rounds: parseInt(els.rounds.value, 10),
      maxWords: parseInt(els.maxWords.value, 10),
      a: {
        provider: els.aProvider.value,
        name: els.aName.value.trim() || 'A',
        personality: els.aPersonality.value.trim(),
      },
      b: {
        provider: els.bProvider.value,
        name: els.bName.value.trim() || 'B',
        personality: els.bPersonality.value.trim(),
      },
      judge: { provider: els.judgeProvider.value, name: PROVIDER_LABEL[els.judgeProvider.value] },
    };

    if (!payload.topic) {
      showError('Впишите тему спора.');
      return;
    }

    try {
      const res = await fetch('/api/debate/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        showError(data.error || 'Не удалось начать спор.');
        return;
      }

      sessionId = data.sessionId;
      stopped = false;

      // Сброс/инициализация UI
      els.chat.innerHTML = '';
      els.verdict.classList.remove('show');
      els.analytics.classList.remove('show');
      els.scoreboard.classList.add('show');
      els.scoreNameA.textContent = payload.a.name;
      els.scoreNameB.textContent = payload.b.name;
      els.topicLine.textContent = `«${payload.topic}»`;
      els.roundTag.textContent = `РАУНД 0/${data.rounds}`;
      els.meterWordsA.style.width = '50%';
      els.meterWordsB.style.width = '50%';

      setRunningUI(true);
      renderThinking(payload.a.name);
      timerHandle = setTimeout(step, 300);
    } catch (e) {
      showError('Не удалось связаться с сервером: ' + e.message);
    }
  });

  els.stopBtn.addEventListener('click', () => {
    stopped = true;
    if (timerHandle) clearTimeout(timerHandle);
    clearThinking();
    setRunningUI(false);
  });

  els.resetBtn.addEventListener('click', () => {
    stopped = true;
    if (timerHandle) clearTimeout(timerHandle);
    clearThinking();
    sessionId = null;
    els.chat.innerHTML = '';
    els.scoreboard.classList.remove('show');
    els.analytics.classList.remove('show');
    els.verdict.classList.remove('show');
    setRunningUI(false);
    clearError();
  });

  loadHealth();
})();
