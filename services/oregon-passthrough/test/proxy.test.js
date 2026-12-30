'use strict';

const { after, before, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createProxyServer } = require('../src/server.js');

function listen(server) {
  return new Promise((resolve, reject) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve(address.port);
    });
    server.on('error', reject);
  });
}

function close(server) {
  return new Promise((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
}

function request(port, options, body) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: options.path,
        method: options.method || 'GET',
        headers: options.headers || {},
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            headersDistinct: res.headersDistinct,
            body: Buffer.concat(chunks),
          });
        });
      }
    );
    req.on('error', reject);
    if (body) {
      req.write(body);
    }
    req.end();
  });
}

function collectBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

describe('oregon pass-through proxy', () => {
  let mock;
  let proxy;
  let mockPort;
  let proxyPort;
  let lastUpstream;
  let mockHandler;

  before(async () => {
    mock = http.createServer(async (req, res) => {
      const body = await collectBody(req);
      lastUpstream = {
        method: req.method,
        url: req.url,
        headers: req.headers,
        body,
      };
      if (mockHandler) {
        mockHandler(req, res, lastUpstream);
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': 'https://localhost',
        'Access-Control-Allow-Credentials': 'true',
      });
      res.end(JSON.stringify({ ok: true, url: req.url }));
    });
    mockPort = await listen(mock);

    proxy = createProxyServer({
      upstreamUrl: `http://127.0.0.1:${mockPort}/engage`,
      timeoutMs: 500,
    });
    proxyPort = await listen(proxy);
  });

  after(async () => {
    await close(proxy);
    await close(mock);
  });

  function resetMock() {
    lastUpstream = null;
    mockHandler = null;
  }

  it('forwards GET requests with the original path', async () => {
    resetMock();
    const res = await request(proxyPort, { path: '/api/auth/me' });
    assert.equal(res.status, 200);
    assert.equal(lastUpstream.method, 'GET');
    assert.equal(lastUpstream.url, '/engage/api/auth/me');
    assert.deepEqual(JSON.parse(res.body.toString('utf8')), {
      ok: true,
      url: '/engage/api/auth/me',
    });
  });

  it('forwards POST requests with a JSON body unchanged', async () => {
    resetMock();
    const payload = JSON.stringify({ email: 'user@example.test', remember: true });
    mockHandler = (_req, res, incoming) => {
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(incoming.body);
    };
    const res = await request(
      proxyPort,
      {
        path: '/api/auth/login',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
        },
      },
      payload
    );
    assert.equal(res.status, 201);
    assert.equal(lastUpstream.method, 'POST');
    assert.equal(lastUpstream.url, '/engage/api/auth/login');
    assert.equal(lastUpstream.headers['content-type'], 'application/json');
    assert.equal(lastUpstream.body.toString('utf8'), payload);
    assert.equal(res.body.toString('utf8'), payload);
  });

  it('forwards POST requests with a raw body unchanged', async () => {
    resetMock();
    const payload = Buffer.from([0x00, 0x7b, 0xff, 0x0a, 0x53, 0x74, 0x72, 0x69, 0x70, 0x65]);
    mockHandler = (_req, res, incoming) => {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      res.end(incoming.body);
    };
    const res = await request(
      proxyPort,
      {
        path: '/api/payments/webhook',
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'Stripe-Signature': 't=1,v1=testsignature',
          'Content-Length': payload.length,
        },
      },
      payload
    );
    assert.equal(res.status, 200);
    assert.equal(lastUpstream.headers['content-type'], 'application/octet-stream');
    assert.equal(lastUpstream.headers['stripe-signature'], 't=1,v1=testsignature');
    assert.deepEqual(lastUpstream.body, payload);
    assert.deepEqual(res.body, payload);
  });

  it('preserves the query string', async () => {
    resetMock();
    const res = await request(proxyPort, { path: '/api/clients?search=acme&page=2' });
    assert.equal(res.status, 200);
    assert.equal(lastUpstream.url, '/engage/api/clients?search=acme&page=2');
  });

  it('forwards Cookie headers and returns Set-Cookie from upstream', async () => {
    resetMock();
    mockHandler = (_req, res) => {
      res.writeHead(200, {
        'Content-Type': 'text/plain',
        'Set-Cookie': ['session=next; Path=/; HttpOnly', 'csrf=token; Path=/'],
      });
      res.end('cookie-ok');
    };
    const res = await request(proxyPort, {
      path: '/api/auth/me',
      headers: { Cookie: 'session=abc; csrf=xyz' },
    });
    assert.equal(res.status, 200);
    assert.equal(lastUpstream.headers.cookie, 'session=abc; csrf=xyz');
    assert.deepEqual(res.headersDistinct['set-cookie'], [
      'session=next; Path=/; HttpOnly',
      'csrf=token; Path=/',
    ]);
  });

  it('forwards Authorization and client IP headers', async () => {
    resetMock();
    const res = await request(proxyPort, {
      path: '/api/proposals',
      headers: {
        Authorization: 'Bearer test-token',
        'X-Forwarded-For': '203.0.113.10',
      },
    });
    assert.equal(res.status, 200);
    assert.equal(lastUpstream.headers.authorization, 'Bearer test-token');
    assert.equal(lastUpstream.headers['x-forwarded-for'], '203.0.113.10');
  });

  it('returns CORS headers from upstream', async () => {
    resetMock();
    const res = await request(proxyPort, {
      path: '/api/auth/me',
      headers: { Origin: 'https://localhost' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers['access-control-allow-origin'], 'https://localhost');
    assert.equal(res.headers['access-control-allow-credentials'], 'true');
  });

  it('passes upstream redirects back without following them', async () => {
    resetMock();
    mockHandler = (_req, res) => {
      res.writeHead(302, { Location: 'https://example.test/elsewhere' });
      res.end();
    };
    const res = await request(proxyPort, { path: '/oauth/callback' });
    assert.equal(res.status, 302);
    assert.equal(res.headers.location, 'https://example.test/elsewhere');
    assert.equal(lastUpstream.url, '/engage/oauth/callback');
  });

  it('serves /healthz locally without calling upstream', async () => {
    resetMock();
    const res = await request(proxyPort, { path: '/healthz' });
    assert.equal(res.status, 200);
    assert.equal(res.body.toString('utf8'), 'ok');
    assert.equal(lastUpstream, null);
    assert.equal(res.headers['cache-control'], 'no-store');
  });

  it('passes upstream HTTP errors through unchanged', async () => {
    resetMock();
    mockHandler = (_req, res) => {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'upstream-busy' }));
    };
    const res = await request(proxyPort, { path: '/api/health' });
    assert.equal(res.status, 503);
    assert.equal(res.body.toString('utf8'), JSON.stringify({ error: 'upstream-busy' }));
  });

  it('returns 502 when the upstream cannot be reached', async () => {
    const closed = http.createServer();
    const closedPort = await listen(closed);
    await close(closed);

    const isolated = createProxyServer({
      upstreamUrl: `http://127.0.0.1:${closedPort}/engage`,
      timeoutMs: 500,
    });
    const isolatedPort = await listen(isolated);
    try {
      const res = await request(isolatedPort, { path: '/api/auth/me' });
      assert.equal(res.status, 502);
    } finally {
      await close(isolated);
    }
  });

  it('returns 504 when the upstream times out', async () => {
    resetMock();
    mockHandler = () => {
      // Leave the response open until the proxy times out.
    };
    const res = await request(proxyPort, { path: '/api/slow' });
    assert.equal(res.status, 504);
  });
});

describe('maintenance mode', () => {
  let proxy;
  let proxyPort;

  before(async () => {
    proxy = createProxyServer({
      upstreamUrl: 'http://127.0.0.1:9/engage',
      maintenanceMode: 'on',
    });
    proxyPort = await listen(proxy);
  });

  after(async () => {
    await close(proxy);
  });

  it('returns 503 with Retry-After 600 for every path except /healthz', async () => {
    for (const path of ['/api/auth/me', '/', '/api/clients?page=1']) {
      const res = await request(proxyPort, { path });
      assert.equal(res.status, 503);
      assert.equal(res.headers['retry-after'], '600');
    }
  });

  it('returns 200 for /healthz even when MAINTENANCE_MODE=on', async () => {
    const res = await request(proxyPort, { path: '/healthz' });
    assert.equal(res.status, 200);
    assert.equal(res.body.toString('utf8'), 'ok');
  });
});

describe('request logging', () => {
  let mock;
  let proxy;
  let mockPort;
  let proxyPort;
  let lines;
  let originalLog;

  before(async () => {
    mock = http.createServer((_req, res) => {
      res.writeHead(204);
      res.end();
    });
    mockPort = await listen(mock);
    proxy = createProxyServer({
      upstreamUrl: `http://127.0.0.1:${mockPort}/engage`,
    });
    proxyPort = await listen(proxy);
    originalLog = console.log;
    lines = [];
    console.log = (line) => {
      lines.push(String(line));
    };
  });

  after(async () => {
    console.log = originalLog;
    await close(proxy);
    await close(mock);
  });

  it('logs method, path without query, status and duration only', async () => {
    lines = [];
    await request(proxyPort, {
      path: '/api/clients?token=secret-value',
      headers: {
        Authorization: 'Bearer should-not-log',
        Cookie: 'session=should-not-log',
        'X-Forwarded-For': '203.0.113.10',
      },
    });
    assert.equal(lines.length, 1);
    assert.match(lines[0], /^GET \/api\/clients 204 \d+ms$/);
    assert.equal(lines[0].includes('token='), false);
    assert.equal(lines[0].includes('secret-value'), false);
    assert.equal(lines[0].includes('Bearer'), false);
    assert.equal(lines[0].includes('203.0.113.10'), false);
  });
});
