import { createHash, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';

const staticFiles = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/chat.js', ['chat.js', 'text/javascript; charset=utf-8']],
  ['/orbit.webp', ['orbit.webp', 'image/webp']],
  ['/mark.svg', ['mark.svg', 'image/svg+xml']],
]);
const hash = (value) => createHash('sha256').update(value).digest();
const csp = "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; form-action 'self'";
const outputLimit = 120_000;
const maxRequestBytes = 250_000;

function json(res, status, value) {
  res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'});
  res.end(JSON.stringify(value));
}

function modelEndpoint(base) {
  try {
    const url = new URL(base || 'https://api.openai.com/v1');
    const localHttp = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if ((!localHttp && url.protocol !== 'https:') || url.username || url.password || url.search || url.hash) return null;
    url.pathname = url.pathname.replace(/\/+$/, '') + '/chat/completions';
    return url;
  } catch {
    return null;
  }
}

async function readMessages(req) {
  const buffers = [];
  let size = 0;
  for await (const chunk of req.iterator({destroyOnReturn: false})) {
    size += chunk.length;
    if (size > maxRequestBytes) {
      req.resume();
      return null;
    }
    buffers.push(chunk);
  }
  let messages;
  try {
    ({ messages } = JSON.parse(Buffer.concat(buffers).toString('utf8')));
  } catch {
    return null;
  }
  if (!Array.isArray(messages) || messages.length > 39 || messages.at(-1)?.role !== 'user') return null;
  if (!messages.every((message, index) => {
    const expectedRole = index % 2 === 0 ? 'user' : 'assistant';
    return message?.role === expectedRole && typeof message.content === 'string' && message.content.trim();
  })) return null;
  if (messages.reduce((total, {content}) => total + content.length, 0) > 40_000 || messages.at(-1).content.length > 4_000) return null;
  return messages.map(({role, content}) => ({role, content}));
}

async function* readModelEvents(body) {
  const decoder = new TextDecoder();
  let buffer = '';
  let fields = [];
  let eventSize = 0;
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, {stream: true});
    let newline = buffer.indexOf('\n');
    while (newline !== -1) {
      const line = buffer.slice(0, newline).replace(/\r$/, '');
      buffer = buffer.slice(newline + 1);
      if (!line && fields.length) {
        const data = fields.join('\n');
        yield data;
        fields = [];
        eventSize = 0;
      } else if (line.startsWith('data:')) {
        const field = line.slice(5).replace(/^ /, '');
        eventSize += field.length;
        if (eventSize > outputLimit) throw new Error('Model event too large');
        fields.push(field);
      }
      newline = buffer.indexOf('\n');
    }
    if (buffer.length > outputLimit) throw new Error('Model line too large');
  }
}

async function streamReply(res, endpoint, key, model, messages) {
  const disconnect = new AbortController();
  const timeout = AbortSignal.timeout(90_000);
  const signal = AbortSignal.any([disconnect.signal, timeout]);
  res.once('close', () => disconnect.abort());
  try {
    const upstream = await fetch(endpoint, {
      method: 'POST',
      headers: {'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json', 'Accept': 'text/event-stream'},
      body: JSON.stringify({model, messages, stream: true}),
      signal,
      redirect: 'error',
    });
    if (!upstream.ok || !upstream.headers.get('content-type')?.toLowerCase().includes('text/event-stream')) {
      await upstream.body?.cancel();
      if (upstream.status === 429) return json(res, 429, {error: '模型服务达到调用限额，请稍后重试。'});
      return json(res, 502, {error: '模型服务暂不可用，请检查服务端模型配置或稍后重试。'});
    }

    res.writeHead(200, {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();
    let total = 0;
    let finished = false;
    for await (const data of readModelEvents(upstream.body)) {
      if (data === '[DONE]') {
        finished = true;
        break;
      }
      const event = JSON.parse(data);
      if (event.error) throw new Error('Model stream error');
      const choice = event.choices?.[0];
      if (choice?.finish_reason) finished = true;
      const delta = choice?.delta?.content;
      if (typeof delta !== 'string' || !delta) continue;
      total += delta.length;
      if (total > outputLimit) throw new Error('Model output too large');
      if (!res.write(JSON.stringify({delta}) + '\n')) await once(res, 'drain', {signal});
    }
    if (!finished || total === 0) throw new Error('Incomplete model reply');
    res.end(JSON.stringify({done: true}) + '\n');
  } catch {
    if (disconnect.signal.aborted) return;
    const error = timeout.aborted ? '模型响应超时，请重试。' : '模型连接中断或回复为空，请重试。';
    if (res.headersSent) res.end(JSON.stringify({error}) + '\n');
    else json(res, timeout.aborted ? 504 : 502, {error});
  }
}

export function createApp(env = process.env) {
  const model = env.MODEL_NAME?.trim() || 'gpt-4.1-mini';
  const key = env.MODEL_API_KEY?.trim();
  const access = env.CHAT_ACCESS_CODE?.trim();
  const accessHash = access && hash(access);
  const endpoint = modelEndpoint(env.MODEL_BASE_URL);
  const ready = Boolean(endpoint && key && accessHash);

  return createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', csp);
    res.setHeader('Cache-Control', 'no-cache');
    const path = req.url.split('?', 1)[0];

    try {
      if (req.method === 'GET') {
        if (path === '/healthz') return json(res, ready ? 200 : 503, {ready});
        if (path === '/api/config') return json(res, 200, {model, ready});
        const entry = staticFiles.get(path);
        if (entry) {
          const [name, type] = entry;
          const file = await readFile(new URL('./public/' + name, import.meta.url));
          res.writeHead(200, {'Content-Type': type});
          return res.end(file);
        }
      }

      if (req.method === 'POST' && (path === '/api/access' || path === '/api/chat')) {
        if (!ready) return json(res, 503, {error: '服务尚未配置，请联系部署者。'});
        const code = req.headers['x-chat-access'];
        if (!code || !timingSafeEqual(hash(code), accessHash)) {
          return json(res, 401, {error: '访问口令无效，请重新输入。'});
        }
        if (path === '/api/access') return json(res, 200, {ok: true});
        if (req.headers['content-type']?.split(';', 1)[0] !== 'application/json') {
          return json(res, 415, {error: '请求格式需要使用 JSON。'});
        }
        const messages = await readMessages(req);
        if (!messages) return json(res, 400, {error: '对话内容为空、过长或格式有误，请检查后重试。'});
        return await streamReply(res, endpoint, key, model, messages);
      }

      json(res, 404, {error: '未找到页面或接口。'});
    } catch {
      if (!res.headersSent && !res.destroyed) json(res, 500, {error: '服务暂时无法处理请求，请重试。'});
      else res.end();
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 8080);
  createApp().listen(port, '0.0.0.0', () => console.log('WenYu listening on port ' + port));
}
