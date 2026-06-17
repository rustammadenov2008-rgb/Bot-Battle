// providers/claude.js
// Опциональный провайдер: Claude может выступать третьей стороной спора
// или независимым судьёй, если в .env указан ANTHROPIC_API_KEY.
// Документация: https://docs.claude.com/en/api/overview

async function generate({ systemPrompt, messages, maxTokens = 220 }) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error('ANTHROPIC_API_KEY не задан в .env');
  }
  const model = process.env.CLAUDE_MODEL || 'claude-sonnet-4-6';

  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      system: systemPrompt,
      messages,
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Claude API вернул ошибку ${response.status}: ${errText.slice(0, 300)}`);
  }

  const data = await response.json();
  const text = (data?.content || [])
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('')
    .trim();

  if (!text) {
    throw new Error('Claude API вернул пустой ответ.');
  }
  return text;
}

module.exports = { generate };
