// Runs the existing Vercel-style Node handlers (api/*.mjs: handler(request, response)) inside a Cloudflare Worker
// (2026-12-27, Vercel Pro 해지 대체). The handlers are not changed: this file only gives them the small part of
// IncomingMessage / ServerResponse they use (method, url, headers, body; statusCode, setHeader, getHeader, end).
import { Buffer } from 'node:buffer';

/** Cloudflare Request -> the request object the handlers read. body is a Buffer (or undefined for GET). */
export async function toNodeRequest(request, maxBodyBytes) {
  const url = new URL(request.url);
  const headers = {};
  request.headers.forEach((value, key) => { headers[key.toLowerCase()] = value; });
  let body;
  if (request.method !== 'GET' && request.method !== 'HEAD' && request.method !== 'OPTIONS') {
    const declared = Number(request.headers.get('content-length') || 0);
    if (maxBodyBytes && declared > maxBodyBytes) body = Buffer.alloc(maxBodyBytes + 1);
    else body = Buffer.from(await request.arrayBuffer());
  }
  return { method: request.method, url: url.pathname + url.search, headers, body };
}

/** A response recorder. done resolves with a Cloudflare Response once end() is called. */
export function createNodeResponse() {
  const headers = new Headers();
  let resolveDone;
  const done = new Promise((resolve) => { resolveDone = resolve; });
  const response = {
    statusCode: 200,
    headersSent: false,
    setHeader(key, value) { headers.set(key, Array.isArray(value) ? value.join(', ') : String(value)); return response; },
    getHeader(key) { return headers.get(key) ?? undefined; },
    removeHeader(key) { headers.delete(key); },
    end(chunk) {
      if (response.headersSent) return response;
      response.headersSent = true;
      const status = response.statusCode || 200;
      const noBody = status === 204 || status === 304;
      resolveDone(new Response(noBody || chunk === undefined || chunk === null ? null : chunk, { status, headers }));
      return response;
    },
  };
  return { response, done };
}

/** Call one handler and return its Response. A handler that returns without end() gets a 500. */
export async function runNodeHandler(handler, request, { maxBodyBytes } = {}) {
  const nodeRequest = await toNodeRequest(request, maxBodyBytes);
  const { response, done } = createNodeResponse();
  try {
    await handler(nodeRequest, response);
  } catch (error) {
    console.error('worker handler failed', String(error?.message || error).slice(0, 300));
    if (!response.headersSent) {
      response.statusCode = 500;
      response.setHeader('content-type', 'application/json; charset=utf-8');
      response.end(JSON.stringify({ code: 'SERVER_ERROR', message: '서버 오류입니다. 잠시 후 다시 시도해 주세요.' }));
    }
  }
  if (!response.headersSent) {
    response.statusCode = 500;
    response.setHeader('content-type', 'application/json; charset=utf-8');
    response.end(JSON.stringify({ code: 'NO_RESPONSE', message: '서버가 응답하지 않았습니다.' }));
  }
  return done;
}
