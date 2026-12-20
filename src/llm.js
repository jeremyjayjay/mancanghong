'use strict';

// 大模型调用封装（DeepSeek 兼容接口，零依赖，走 Node 20 内置 fetch）
// 密钥只从环境变量读取：绝不写进代码、前端或 git

const BASE_URL = (process.env.LLM_BASE_URL || 'https://api.deepseek.com').replace(/\/+$/, '');
const MODEL = process.env.LLM_MODEL || 'deepseek-flash';
const API_KEY = process.env.DEEPSEEK_API_KEY || process.env.LLM_API_KEY || '';

function enabled() {
  return Boolean(API_KEY);
}

async function chat(messages, opts = {}) {
  if (!API_KEY) throw new Error('未配置大模型密钥，请设置 DEEPSEEK_API_KEY');
  const { maxTokens = 1600, temperature = 0.3, timeout = 120000 } = opts;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(`${BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${API_KEY}` },
      body: JSON.stringify({ model: MODEL, messages, max_tokens: maxTokens, temperature }),
      signal: ctrl.signal
    });
    if (!res.ok) {
      const detail = (await res.text()).slice(0, 200);
      throw new Error(`大模型接口 ${res.status}：${detail}`);
    }
    const data = await res.json();
    const choice = (data.choices && data.choices[0]) || {};
    const text = ((choice.message && choice.message.content) || '').trim();
    const finishReason = choice.finish_reason || '';
    if (!text) {
      // 思考型模型可能把预算全花在 reasoning 上，正文为空
      throw new Error(`模型未返回正文（finish_reason=${finishReason || 'unknown'}），请重试或调大 token 上限`);
    }
    return { text, usage: data.usage || null, model: data.model || MODEL, finishReason };
  } catch (err) {
    if (err.name === 'AbortError') throw new Error('大模型响应超时，请稍后重试');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { enabled, chat, model: MODEL };
