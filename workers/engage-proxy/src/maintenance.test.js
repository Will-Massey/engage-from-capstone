import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import worker from './index.js';
import {
  MAINTENANCE_API_BODY,
  MAINTENANCE_CACHE_CONTROL,
  MAINTENANCE_PAGE_MESSAGE,
  MAINTENANCE_RETRY_AFTER,
  isEngageApiPath,
  isMaintenanceMode,
  maintenanceResponse,
} from './maintenance.js';

const FRONTEND = 'https://engage-frontend-0g6u.onrender.com';
const BACKEND = 'https://engage-backend-e1ue.onrender.com';
const APEX = 'https://capstonesoftware.co.uk';
const WWW = 'https://www.capstonesoftware.co.uk';
const HOSTS = [APEX, WWW];
const SPA_HTML = '<div id="root">engage-spa-shell</div>';
const ctx = { waitUntil() {} };

function installCache() {
  const previous = globalThis.caches;
  const puts = [];
  globalThis.caches = {
    default: {
      async match() {
        return undefined;
      },
      async put(key, response) {
        puts.push({ key, response });
      },
    },
  };
  return {
    puts,
    restore() {
      globalThis.caches = previous;
    },
  };
}

function installFetch() {
  const previous = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    calls.push({ url, method: init?.method });
    if (url.startsWith(FRONTEND)) {
      return new Response(SPA_HTML, {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    }
    if (url.startsWith(BACKEND)) {
      return new Response('{"status":"ok"}', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response(`unexpected ${url}`, { status: 599 });
  };
  return {
    calls,
    restore() {
      globalThis.fetch = previous;
    },
  };
}

async function withUpstream(run) {
  const cache = installCache();
  const upstream = installFetch();
  try {
    await run(upstream.calls, cache.puts);
  } finally {
    upstream.restore();
    cache.restore();
  }
}

function assertMaintenanceHeaders(response) {
  assert.equal(response.status, 503);
  assert.equal(response.headers.get('Retry-After'), MAINTENANCE_RETRY_AFTER);
  assert.equal(response.headers.get('Cache-Control'), MAINTENANCE_CACHE_CONTROL);
}

test('wrangler config does not declare MAINTENANCE_MODE, so a deploy cannot switch it off', () => {
  const wranglerPath = join(dirname(fileURLToPath(import.meta.url)), '../wrangler.jsonc');
  const raw = readFileSync(wranglerPath, 'utf8');

  assert.doesNotMatch(raw, /"vars"\s*:/);
  assert.doesNotMatch(raw, /\[vars\]/);
  assert.match(raw, /"keep_vars"\s*:\s*true/);
});

test('isMaintenanceMode is on only for the value on', () => {
  assert.equal(isMaintenanceMode({ MAINTENANCE_MODE: 'on' }), true);
  assert.equal(isMaintenanceMode({ MAINTENANCE_MODE: 'ON' }), true);
  assert.equal(isMaintenanceMode({ MAINTENANCE_MODE: ' on ' }), true);
  assert.equal(isMaintenanceMode({ MAINTENANCE_MODE: 'off' }), false);
  assert.equal(isMaintenanceMode({ MAINTENANCE_MODE: '' }), false);
  assert.equal(isMaintenanceMode({}), false);
  assert.equal(isMaintenanceMode(undefined), false);
});

test('isEngageApiPath matches /engage/api and nested API routes only', () => {
  assert.equal(isEngageApiPath('/engage/api'), true);
  assert.equal(isEngageApiPath('/engage/api/auth/me'), true);
  assert.equal(isEngageApiPath('/engage/api/proposals'), true);
  assert.equal(isEngageApiPath('/engage/'), false);
  assert.equal(isEngageApiPath('/engage/login'), false);
  assert.equal(isEngageApiPath('/engage/ping'), false);
  assert.equal(isEngageApiPath('/engage/guides'), false);
});

test('maintenanceResponse uses JSON for API paths and HTML for pages', async () => {
  const api = maintenanceResponse('/engage/api/auth/me');
  assertMaintenanceHeaders(api);
  assert.equal(api.headers.get('Content-Type'), 'application/json; charset=utf-8');
  assert.equal(await api.text(), MAINTENANCE_API_BODY);

  const page = maintenanceResponse('/engage/login');
  assertMaintenanceHeaders(page);
  assert.match(page.headers.get('Content-Type'), /text\/html/);
  const html = await page.text();
  assert.match(html, /lang="en-GB"/);
  assert.equal(html.includes(MAINTENANCE_PAGE_MESSAGE), true);
  assert.doesNotMatch(html, /Render|Neon|Oregon|Frankfurt|London|Cloudflare|database/i);
  assert.doesNotMatch(html, /fail/i);
  assert.equal(html.includes('\u2014'), false);
});

test('maintenance on returns 503 for API and page paths on both hosts', async () => {
  await withUpstream(async (calls, puts) => {
    for (const origin of HOSTS) {
      const api = await worker.fetch(
        new Request(`${origin}/engage/api/auth/me`),
        { MAINTENANCE_MODE: 'on' },
        ctx
      );
      assertMaintenanceHeaders(api);
      assert.equal(api.headers.get('Content-Type'), 'application/json; charset=utf-8');
      assert.equal(await api.text(), MAINTENANCE_API_BODY);

      const page = await worker.fetch(
        new Request(`${origin}/engage/login`),
        { MAINTENANCE_MODE: 'on' },
        ctx
      );
      assertMaintenanceHeaders(page);
      assert.match(page.headers.get('Content-Type'), /text\/html/);
      assert.equal((await page.text()).includes(MAINTENANCE_PAGE_MESSAGE), true);

      const root = await worker.fetch(
        new Request(`${origin}/engage/`),
        { MAINTENANCE_MODE: 'on' },
        ctx
      );
      assertMaintenanceHeaders(root);
      assert.equal((await root.text()).includes(MAINTENANCE_PAGE_MESSAGE), true);
    }

    assert.equal(calls.length, 0);
    assert.equal(puts.length, 0);
  });
});

test('POST while maintenance is on returns 503 and does not reach upstream', async () => {
  await withUpstream(async (calls, puts) => {
    for (const origin of HOSTS) {
      const apiPost = await worker.fetch(
        new Request(`${origin}/engage/api/proposals`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{"title":"Quarterly accounts"}',
        }),
        { MAINTENANCE_MODE: 'on' },
        ctx
      );
      assertMaintenanceHeaders(apiPost);
      assert.equal(await apiPost.text(), MAINTENANCE_API_BODY);

      const pagePost = await worker.fetch(
        new Request(`${origin}/engage/login`, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: 'email=practice%40example.test',
        }),
        { MAINTENANCE_MODE: 'on' },
        ctx
      );
      assertMaintenanceHeaders(pagePost);
      assert.equal((await pagePost.text()).includes(MAINTENANCE_PAGE_MESSAGE), true);
    }

    assert.equal(calls.length, 0);
    assert.equal(puts.length, 0);
  });
});

test('maintenance off or unset keeps existing API and page routing on both hosts', async () => {
  await withUpstream(async (calls) => {
    for (const env of [{}, { MAINTENANCE_MODE: 'off' }, { MAINTENANCE_MODE: '' }]) {
      for (const origin of HOSTS) {
        calls.length = 0;

        const api = await worker.fetch(new Request(`${origin}/engage/api/auth/me`), env, ctx);
        assert.equal(api.status, 200);
        assert.equal(await api.text(), '{"status":"ok"}');
        assert.equal(calls.length, 1);
        assert.equal(calls[0].url, `${BACKEND}/api/auth/me`);

        calls.length = 0;
        const page = await worker.fetch(new Request(`${origin}/engage/login`), env, ctx);
        assert.equal(page.status, 200);
        assert.equal(await page.text(), SPA_HTML);
        assert.equal(calls.length, 1);
        assert.equal(calls[0].url.startsWith(`${FRONTEND}/engage/index.html`), true);
      }
    }
  });
});
