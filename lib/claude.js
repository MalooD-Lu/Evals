// Anthropic API direct - claude-sonnet-4-5
// Env: ANTHROPIC_API_KEY
const ENDPOINT = 'https://api.anthropic.com/v1/messages';
const MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-5';

export async function callClaude({ system, user, maxTokens = 2000, jsonMode = true }) {
  const body = {
    model: MODEL,
    max_tokens: maxTokens,
    temperature: 0.2,
    ...(system ? { system } : {}),
    messages: [{ role: 'user', content: user }],
  };

  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: {
      'x-api-key': process.env.ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const t = await res.text();
    throw new Error(`Claude API ${res.status}: ${t}`);
  }
  const data = await res.json();
  // Anthropic returns { content: [{ type: 'text', text: '...' }, ...] }
  const content = (data?.content || []).filter(b => b.type === 'text').map(b => b.text).join('');

  if (!jsonMode) return { text: content, raw: data };

  let cleaned = content.trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  }
  const first = cleaned.indexOf('{');
  const last = cleaned.lastIndexOf('}');
  if (first !== -1 && last !== -1) cleaned = cleaned.slice(first, last + 1);
  try {
    return { json: JSON.parse(cleaned), text: content };
  } catch (e) {
    console.error('Claude JSON parse failed:', cleaned.slice(0, 500));
    return { json: null, text: content, error: e.message };
  }
}
