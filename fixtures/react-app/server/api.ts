// The fixture's fake API, served by both `vite` (dev, 47173) and `vite preview` (47174).
import type { Plugin, Connect } from 'vite';
import type { IncomingMessage, ServerResponse } from 'node:http';

// A valid 1×1 PNG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

// About 300 KB of JSON.
const BIG = (() => {
  const items: { id: number; name: string; description: string }[] = [];
  let size = 2;
  for (let id = 1; size < 300 * 1024; id++) {
    const item = { id, name: `Item ${id}`, description: 'A product used to make a large response body. '.repeat(2) };
    items.push(item);
    size += JSON.stringify(item).length + 1;
  }
  return JSON.stringify(items);
})();

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let text = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => { text += chunk; });
    req.on('end', () => resolve(text));
    req.on('error', () => resolve(text));
  });
}

function sendJson(res: ServerResponse, status: number, value: unknown): void {
  const body = typeof value === 'string' ? value : JSON.stringify(value);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' });
  res.end(body);
}

const handler: Connect.NextHandleFunction = (req, res, next) => {
  const url = new URL(req.url || '/', 'http://fixture.local');
  if (!url.pathname.startsWith('/api/')) return next();
  const route = `${req.method} ${url.pathname}`;
  void (async () => {
    await readBody(req);
    switch (route) {
      case 'POST /api/cart':
        return sendJson(res, 200, { ok: true, count: 3 });
      case 'POST /api/cart-fail':
        return sendJson(res, 500, { error: 'Out of stock' });
      case 'GET /api/items':
        return sendJson(res, 200, [{ id: 1 }, { id: 2 }]);
      case 'GET /api/ping':
        return sendJson(res, 200, { ok: true });
      case 'POST /api/login':
        return sendJson(res, 200, { token: 't0k3n', user: { name: 'Ada' } });
      case 'GET /api/big':
        return sendJson(res, 200, BIG);
      case 'GET /api/image':
        res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': PNG.length, 'Cache-Control': 'no-store' });
        return res.end(PNG);
      case 'GET /api/stream': {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
        let n = 0;
        const tick = () => {
          n += 1;
          res.write(`data: chunk ${n}\n\n`);
          if (n < 3) setTimeout(tick, 200);
          else res.end();
        };
        tick();
        return;
      }
      default:
        return sendJson(res, 404, { error: 'Not found' });
    }
  })();
};

export function fixtureApi(): Plugin {
  return {
    name: 'fixture-api',
    configureServer(server) {
      server.middlewares.use(handler);
    },
    configurePreviewServer(server) {
      server.middlewares.use(handler);
    },
  };
}
