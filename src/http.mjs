import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const files = new Map([
  ['/', ['index.html', 'text/html']],
  ['/pilot.css', ['pilot.css', 'text/css']],
  ['/pilot.mjs', ['pilot.mjs', 'text/javascript']],
  ['/transport.mjs', ['transport.mjs', 'text/javascript']],
]);
const headers = {
  'cache-control': 'no-store',
  'content-security-policy': "default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
};
const error = (status, message, code) => Object.assign(new Error(message), { status, code });

function send(response, status, body, type = 'application/json', extra = {}) {
  response.writeHead(status, { ...headers, 'content-type': type + '; charset=utf-8', ...extra });
  response.end(type === 'application/json' ? JSON.stringify(body) + '\n' : body);
}

function urlFor(request) {
  const host = request.headers.host;
  if (!/^(?:127\.0\.0\.1|localhost)(?::\d{1,5})?$/.test(host ?? '') || !/^\/(?!\/)/.test(request.url ?? '')) {
    throw error(403, 'Use the local pilot address.');
  }
  const origin = 'http://' + host;
  if (request.headers.origin && request.headers.origin !== origin) throw error(403, 'Cross-origin requests are disabled.');
  try { return new URL(request.url, origin); }
  catch { throw error(400, 'Invalid local request URL.'); }
}

async function readJson(request) {
  const limit = 16 * 1024;
  if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw error(415, 'Use application/json.');
  }
  if (Number(request.headers['content-length']) > limit) throw error(413, 'Request body is too large.');
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) throw error(413, 'Request body is too large.');
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw error(422, 'Provide a JSON object.');
    return value;
  } catch (failure) {
    if (failure.status) throw failure;
    throw error(422, 'Invalid UTF-8 JSON body.');
  }
}

export async function makeServer({ pilot, evaluation, impact, handoff, modelShadow, onError = console.error }) {
  const assets = new Map(await Promise.all([...files].map(async ([route, [filename, type]]) => {
    return [route, { type, body: await readFile(new URL('../public/' + filename, import.meta.url)) }];
  })));

  return createServer({ requestTimeout: 20000, headersTimeout: 10000 }, async (request, response) => {
    try {
      const url = urlFor(request);
      const path = url.pathname;
      if (request.method === 'GET') {
        const asset = assets.get(path);
        if (asset) return send(response, 200, asset.body, asset.type);
        if (path === '/api/tickets') {
          const items = url.searchParams.get('view') === 'summary' ? pilot.summaries() : pilot.list();
          return send(response, 200, { items });
        }
        if (path === '/api/metrics') return send(response, 200, pilot.metrics());
        if (path === '/api/evaluation') return send(response, 200, evaluation);
        if (path === '/api/handoff') {
          return send(response, 200, handoff, 'text/html', {
            'content-disposition': 'attachment; filename="Marketplace-Resolution-Pilot-Brief.html"',
          });
        }
        const route = /^\/api\/tickets\/([A-Za-z0-9_-]{1,100})(\/export)?$/.exec(path);
        if (route) {
          const detail = pilot.detail(route[1]);
          if (!route[2]) return send(response, 200, detail);
          return send(response, 200, detail, 'application/json', {
            'content-disposition': 'attachment; filename="pilot-ticket-evidence.json"',
          });
        }
      }
      if (request.method === 'POST') {
        if (path === '/api/tickets') return send(response, 200, pilot.intake(await readJson(request)));
        if (path === '/api/impact') {
          const settings = await readJson(request);
          try { return send(response, 200, impact(evaluation, settings)); }
          catch (failure) { throw error(422, failure.message); }
        }
        const route = /^\/api\/tickets\/([A-Za-z0-9_-]{1,100})\/(process|review)$/.exec(path);
        if (route) {
          const input = await readJson(request);
          if (route[2] === 'process' && !['live', 'shadow'].includes(input.mode)) {
            throw error(422, 'Choose live or shadow mode.');
          }
          const result = pilot[route[2]](route[1], input);
          const advisory = route[2] === 'process' && input.mode === 'shadow' && modelShadow
            ? await modelShadow(result.message, result.decision) : undefined;
          return send(response, 200, { ...result, ...advisory });
        }
      }
      throw error(404, 'Endpoint not found.');
    } catch (failure) {
      if (response.destroyed) return;
      if (failure.status >= 400 && failure.status < 500) {
        if (failure.status === 413) response.setHeader('connection', 'close');
        return send(response, failure.status, { error: failure.message, code: failure.code });
      }
      onError(failure);
      return send(response, 500, { error: 'The pilot could not complete the request.' });
    }
  });
}
