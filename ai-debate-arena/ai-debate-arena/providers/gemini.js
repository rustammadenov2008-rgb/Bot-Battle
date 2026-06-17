// providers/gemini.js
// Google Gemini API (generateContent).
// Документация: https://ai.google.dev/gemini-api/docs

async function generate({ systemPrompt, messages, maxTokens = 220 }) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY не задан в .env');
  }
  const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash';

  // Gemini использует роли 'user' и 'model' вместо 'user'/'assistant'.
  const contents = messages.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents,
      generationConfig: {
        maxOutputTokens: maxTokens,
        temperature: 0.9,
      },
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Gemini API вернул ошибку ${response.status}: ${errText.slice(0, 300)}`);
  }

  const data = await response.json();
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const text = parts.map((p) => p.text || '').join('').trim();

  if (!text) {
    const blockReason = data?.promptFeedback?.blockReason;
    throw new Error(
      blockReason
        ? `Gemini заблокировал ответ (причина: ${blockReason}).`
        : 'Gemini API вернул пустой ответ.'
    );
  }
  return text;
}

module.exports = { generate };
