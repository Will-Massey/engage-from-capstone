'use strict';

const http = require('node:http');
const https = require('node:https');
const { URL } = require('node:url');

const DEFAULT_UPSTREAM = 'https://capstonesoftware.co.uk/engage';
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_PORT = 10000;

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailers',
  'transfer-encoding',
  'upgrade',
]);

function pathWithoutQuery(url) {
  const queryIndex = url.indexOf('?');
  return queryIndex === -1 ? url : url.slice(0, queryIndex);
}

function decodePathCandidate(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

function pathHasDotDotSegment(rawPath) {
  const candidates = [rawPath];
  const decodedPath = decodePathCandidate(rawPath);
  if (decodedPath !== null && decodedPath !== rawPath) {
    candidates.push(decodedPath);
  }

  for (const candidate of candidates) {
    for (const segment of candidate.split('/')) {
      if (segment === '..') {
        return true;
      }
      const decodedSegment = decodePathCandidate(segment);
      if (decodedSegment === '..') {
        return true;
      }
    }
  }
  return false;
}

function headerValues(value) {
  if (value === undefined) {
    return [];
  }
  return Array.isArray(value) ? value : [value];
}

function connectionListedHeaders(headers) {
  const names = new Set();
  const sources = [];
  if (headers) {
    sources.push(headers.connection);
    if (headers.Connection) {
      sources.push(headers.Connection);
    }
  }
  for (const source of sources) {
    for (const value of headerValues(source)) {
      for (const part of String(value).split(',')) {
        const name = part.trim().toLowerCase();
        if (name) {
          names.add(name);
        }
      }
    }
  }
  return names;
}

function isHopByHopHeader(name, connectionNames) {
  return HOP_BY_HOP.has(name) || connectionNames.has(name);
}

function isMaintenanceOn(value) {
  return String(value || '') === 'on';
}

function readPort() {
  const raw = process.env.PORT;
  if (raw === undefined || raw === '') {
    return DEFAULT_PORT;
  }
  const port = Number(raw);
  return Number.isInteger(port) && port > 0 ? port : DEFAULT_PORT;
}

function readTimeoutMs(override) {
  if (override !== undefined) {
    return override;
  }
  const raw = process.env.UPSTREAM_TIMEOUT_MS;
  if (raw === undefined || raw === '') {
    return DEFAULT_TIMEOUT_MS;
  }
  const timeoutMs = Number(raw);
  return Number.isInteger(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_TIMEOUT_MS;
}

function sendLocal(res, status, headers, body) {
  const payload = body == null ? '' : String(body);
  res.writeHead(status, {
    'Cache-Control': 'no-store',
    Pragma: 'no-cache',
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    ...headers,
  });
  res.end(payload);
}

function logRequest(method, path, status, startedAt) {
  const durationMs = Date.now() - startedAt;
  console.log(`${method} ${path} ${status} ${durationMs}ms`);
}

function clientForwardedFor(req) {
  const incoming = req.headers['x-forwarded-for'];
  if (typeof incoming === 'string' && incoming.trim() !== '') {
    return incoming;
  }
  if (Array.isArray(incoming) && incoming.length > 0) {
    return incoming.join(', ');
  }
  return req.socket.remoteAddress || '';
}

function buildForwardHeaders(req, target) {
  const headers = {};
  const connectionNames = connectionListedHeaders(req.headers);
  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined) {
      continue;
    }
    if (isHopByHopHeader(name, connectionNames) || name === 'host') {
      continue;
    }
    headers[name] = value;
  }
  headers.host = target.host;
  headers['x-forwarded-proto'] = 'https';
  const forwardedFor = clientForwardedFor(req);
  if (forwardedFor) {
    headers['x-forwarded-for'] = forwardedFor;
  }
  return headers;
}

function copyUpstreamHeaders(upstreamRes, res) {
  const distinct = upstreamRes.headersDistinct || {};
  const connectionNames = connectionListedHeaders(upstreamRes.headers);
  for (const [name, values] of Object.entries(distinct)) {
    if (!values || isHopByHopHeader(name, connectionNames)) {
      continue;
    }
    res.setHeader(name, values.length === 1 ? values[0] : values);
  }
}

function joinUpstreamUrl(upstreamBase, requestUrl) {
  const base = String(upstreamBase).replace(/\/$/, '');
  const suffix = requestUrl.startsWith('/') ? requestUrl : `/${requestUrl}`;
  return new URL(`${base}${suffix}`);
}

function proxyRequest(req, res, options) {
  let target;
  try {
    target = joinUpstreamUrl(options.upstreamUrl, req.url || '/');
  } catch {
    sendLocal(res, 502, {}, 'Bad gateway');
    return;
  }

  const transport = target.protocol === 'https:' ? https : http;
  const headers = buildForwardHeaders(req, target);
  let timedOut = false;
  let settled = false;

  const fail = (status, body) => {
    if (settled) {
      return;
    }
    settled = true;
    if (res.headersSent) {
      res.destroy();
      return;
    }
    sendLocal(res, status, {}, body);
  };

  const upstreamReq = transport.request(
    {
      protocol: target.protocol,
      hostname: target.hostname,
      port: target.port || (target.protocol === 'https:' ? 443 : 80),
      path: `${target.pathname}${target.search}`,
      method: req.method,
      headers,
    },
    (upstreamRes) => {
      if (settled) {
        upstreamRes.resume();
        return;
      }
      settled = true;
      copyUpstreamHeaders(upstreamRes, res);
      res.writeHead(upstreamRes.statusCode || 502);
      upstreamRes.pipe(res);
      upstreamRes.on('error', () => {
        res.destroy();
      });
    }
  );

  upstreamReq.setTimeout(options.timeoutMs, () => {
    timedOut = true;
    upstreamReq.destroy();
  });

  upstreamReq.on('error', (err) => {
    if (timedOut || err.code === 'ETIMEDOUT' || err.code === 'ESOCKETTIMEDOUT') {
      fail(504, 'Gateway timeout');
      return;
    }
    fail(502, 'Bad gateway');
  });

  req.on('aborted', () => {
    upstreamReq.destroy();
  });

  req.pipe(upstreamReq);
}

function createProxyServer(options = {}) {
  const upstreamUrl = options.upstreamUrl || process.env.UPSTREAM_URL || DEFAULT_UPSTREAM;
  const timeoutMs = readTimeoutMs(options.timeoutMs);
  const maintenanceMode =
    options.maintenanceMode !== undefined ? options.maintenanceMode : process.env.MAINTENANCE_MODE;

  return http.createServer((req, res) => {
    const startedAt = Date.now();
    const method = req.method || 'GET';
    const path = pathWithoutQuery(req.url || '/');
    let logged = false;

    const logOnce = () => {
      if (logged) {
        return;
      }
      logged = true;
      logRequest(method, path, res.statusCode || 0, startedAt);
    };

    res.on('finish', logOnce);
    res.on('close', logOnce);

    if (pathHasDotDotSegment(path)) {
      sendLocal(res, 400, {}, 'Bad request');
      return;
    }

    if (path === '/healthz') {
      sendLocal(res, 200, {}, 'ok');
      return;
    }

    if (isMaintenanceOn(maintenanceMode)) {
      sendLocal(res, 503, { 'Retry-After': '600' }, 'Service unavailable');
      return;
    }

    proxyRequest(req, res, { upstreamUrl, timeoutMs });
  });
}

function startFromEnv() {
  const port = readPort();
  const server = createProxyServer();
  server.listen(port, '0.0.0.0');
  return server;
}

if (require.main === module) {
  startFromEnv();
}

module.exports = {
  DEFAULT_UPSTREAM,
  createProxyServer,
  startFromEnv,
};
