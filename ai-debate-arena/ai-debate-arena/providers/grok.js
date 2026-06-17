// providers/grok.js
// xAI Grok использует API, совместимый по форме с OpenAI Chat Completions.
// Документация: https://docs.x.ai/

async function generate({ systemPrompt, messages, maxTokens = 220 }) {
  const apiKey = process.env.GROK_API_KEY;
  if (!apiKey) {
    throw new Error('GROK_API_KEY не задан в .env');
  }
  const model = process.env.GROK_MODEL || 'grok-4.3';

  const response = await fetch('https://api.x.ai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: [{ role: 'system', content: systemPrompt }, ...messages],
      max_tokens: maxTokens,
      temperature: 0.9,
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Grok API вернул ошибку ${response.status}: ${errText.slice(0, 300)}`);
  }

  const data = await response.json();
  const text = data?.choices?.[0]?.message?.content;
  if (!text) {
    throw new Error('Grok API вернул пустой ответ.');
  }
  return text;
}

module.exports = { generate };
