import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { createRequire } from 'node:module';
const { measureGeometry, MEASURE_TIMEOUT_MS } = createRequire(import.meta.url)('../backend-client.cjs');

// 1.10.0's main-process handler, verbatim, with the timeout injectable: the parity oracle.
async function reference(baseUrl, geometry, timeoutMs) {
  const response = await fetch(`${baseUrl}/measure`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(geometry),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.detail || `Measurement update failed with status ${response.status}.`);
  }
  return response.json();
}
const outcome = (promise) => promise.then((value) => ({ value }), (error) => ({ name: error?.name, message: error?.message }));

let server;
let origin;

before(async () => {
  server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const route = req.url.split('/')[1];
      const json = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(body); };
      switch (route) {
        case 'ok': return json(200, '{"measurements":{"SS":42},"geometry":{}}');
        case 'e422': return json(422, '{"detail":"x"}');
        case 'e422arr': return json(422, '{"detail":[{"loc":["body"],"msg":"bad","type":"value_error"}]}');
        case 'e500': res.writeHead(500, { 'content-type': 'text/plain' }); return res.end('boom');
        case 'e500null': return json(500, 'null');
        case 'badjson': return json(200, '{not json');
        case 'empty': res.writeHead(200); return res.end();
        case 'bom': res.writeHead(200); return res.end(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('{"ok":true}')]));
        case 'chunked':
          res.writeHead(200);
          res.write(Buffer.from([0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xc3]));
          return setTimeout(() => res.end(Buffer.from([0xa9, 0x22, 0x7d])), 20);
        case 'hang': return undefined;
        case 'hangbody': res.writeHead(200, { 'content-length': 100 }); return void res.write('{"a":');
        case 'e500hang': res.writeHead(500, { 'content-length': 100 }); return void res.write('{"detail":');
        case 'reset': res.writeHead(200, { 'content-length': 100 }); return void res.write('{"a":', () => res.socket.destroy());
        case 'e500reset': res.writeHead(500, { 'content-length': 100 }); return void res.write('{"detail":', () => res.socket.destroy());
        case 'rstbody': res.writeHead(200, { 'content-length': 100 }); res.write('{"a":'); return void setTimeout(() => res.socket.resetAndDestroy(), 50);
        case 'e500rstbody': res.writeHead(500, { 'content-length': 100 }); res.write('{"detail":'); return void setTimeout(() => res.socket.resetAndDestroy(), 50);
        case 'resetnohead': return req.socket.destroy();
        case 'echo': return json(200, JSON.stringify({ method: req.method, headers: req.headers, body: Buffer.concat(chunks).toString('utf8') }));
        default: return json(404, '{}');
      }
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.closeAllConnections();
  server.close();
});

async function closedPort() {
  const probe = http.createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  probe.close();
  await once(probe, 'close');
  return port;
}

// What 1.10.0's handler itself gives on the routes whose wording the design pins: a route that stops testing what it
// names (a reset that lands before the headers, say) fails here instead of passing quietly.
const PINNED = {
  hang: { name: 'TimeoutError', message: 'The operation was aborted due to timeout' },
  hangbody: { name: 'TimeoutError', message: 'The operation was aborted due to timeout' },
  e500hang: { name: 'Error', message: 'Measurement update failed with status 500.' },
  reset: { name: 'TypeError', message: 'terminated' },
  e500reset: { name: 'Error', message: 'Measurement update failed with status 500.' },
  rstbody: { name: 'TypeError', message: 'terminated' },
  e500rstbody: { name: 'Error', message: 'Measurement update failed with status 500.' },
  resetnohead: { name: 'TypeError', message: 'fetch failed' },
  e500null: { name: 'TypeError', message: "Cannot read properties of null (reading 'detail')" },
};

test('measureGeometry matches 1.10.0\'s handler on every route', async () => {
  const geometry = { vertebrae: { L1: { superior: [[1, 2], [3, 4]] } }, note: 'é' };
  for (const route of ['ok', 'e422', 'e422arr', 'e500', 'e500null', 'badjson', 'empty', 'bom', 'chunked', 'hang', 'hangbody',
    'e500hang', 'reset', 'e500reset', 'rstbody', 'e500rstbody', 'resetnohead']) {
    const baseUrl = `${origin}/${route}`;
    const expected = await outcome(reference(baseUrl, geometry, 150));
    if (PINNED[route]) assert.deepEqual(expected, PINNED[route], `${route}: the reference itself`);
    // A call that never settles must fail here, not hang the run: bound it well past its own 150 ms timeout.
    const unsettled = new Promise((resolve) => setTimeout(resolve, 2000, { name: 'NEVER_SETTLED', message: route }));
    const actual = await Promise.race([outcome(measureGeometry({ baseUrl, geometry, timeoutMs: 150 })), unsettled]);
    assert.deepEqual(actual, expected, route);
  }
});

test('a refused connection fails at once with fetch failed', async () => {
  const closed = await closedPort();
  const baseUrl = `http://127.0.0.1:${closed}`;
  assert.deepEqual(await outcome(reference(baseUrl, {}, 150)), { name: 'TypeError', message: 'fetch failed' });
  const started = performance.now();
  assert.deepEqual(await outcome(measureGeometry({ baseUrl, geometry: {} })), { name: 'TypeError', message: 'fetch failed' });
  assert.ok(performance.now() - started < 100, 'under 100 ms');
});

test('MEASURE_TIMEOUT_MS is a minute', () => {
  assert.equal(MEASURE_TIMEOUT_MS, 60000);
});

test('the request is a JSON POST of the geometry, sent on a fresh connection', async () => {
  const geometry = { vertebrae: {}, note: 'é' };
  const seen = await measureGeometry({ baseUrl: `${origin}/echo`, geometry });
  assert.equal(seen.method, 'POST');
  assert.equal(seen.headers['content-type'], 'application/json');
  assert.equal(seen.headers['content-length'], String(Buffer.byteLength(JSON.stringify(geometry))));
  assert.equal(seen.headers.connection, 'close');
  assert.equal(seen.body, JSON.stringify(geometry));
});
