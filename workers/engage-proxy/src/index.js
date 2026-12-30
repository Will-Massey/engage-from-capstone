/**
 * Routes capstonesoftware.co.uk/engage → Engage on Render (same-origin API + SPA).
 *
 * /engage/api/*   → engage-backend.onrender.com/api/*
 * /engage/ping    → engage-backend.onrender.com/ping
 * /engage/mtd-repricing[/] → 301 /mtd-repricing/ (Pages lead magnet; query preserved)
 * /engage/proposal-checklist[/] → 301 /proposal-checklist/
 * /engage/per-seat-tax[/] → 301 /per-seat-tax/
 * /engage/guides and /engage/guides/* (GET, HEAD)
 *                 → capstone-site Pages. Fetch the pages.dev hostname: the apex
 *                   route is this worker, so an apex fetch would call it again.
 *                   A missing page is returned as Pages sent it, including a 404
 *                   with the site not-found page. Do not fall through to the SPA,
 *                   or the URL is published as HTTP 200. Redirects stay on the
 *                   host the visitor used (www stays www).
 * /engage/assets/*, /engage/images/* → engage-frontend (nested under /engage on Render)
 * /engage/*       → engage-frontend SPA (index.html for client routes)
 *                 Do not splat every /engage/* slug — login/register stay on the app.
 *
 * Edge cache: hashed /engage/assets/* (immutable) + SPA index.html shell (60s).
 */

import { cachePolicyForPath, spaIndexCacheKey, withCacheControl } from './cachePolicy.js';
import { firstTouchSearch, rewriteEngageRegisterLinks } from './attributionLinks.js';
import { isMaintenanceMode, maintenanceResponse } from './maintenance.js';

const FRONTEND_UPSTREAM = 'https://engage-frontend-0g6u.onrender.com';
const BACKEND_UPSTREAM = 'https://engage-backend-e1ue.onrender.com';
/** capstone-site Pages. The apex hostname routes /engage* back into this worker. */
const PAGES_UPSTREAM = 'https://capstone-site-1i5.pages.dev';
const PREFIX = '/engage';

/**
 * Hosts a Pages redirect may name. Rewrite these onto the host the visitor
 * used so a www request is not sent to the apex or to pages.dev.
 */
const GUIDE_REDIRECT_HOSTS = new Set([
  'capstone-site-1i5.pages.dev',
  'capstonesoftware.co.uk',
  'www.capstonesoftware.co.uk',
]);

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/**
 * Security headers for the public SPA + its assets. The React app is otherwise
 * served with no CSP/anti-framing headers, so the public proposal/sign pages are
 * clickjackable. These are applied to the client-facing (frontend) responses only,
 * never to the API proxy path.
 *
 * CSP notes:
 *  - script-src is locked to 'self' + the hash of the inline theme-flash bootstrap
 *    in index.html (keeps a static inline script working without 'unsafe-inline')
 *    + Stripe.js. No 'unsafe-eval'.
 *  - style-src keeps 'unsafe-inline' (React inline styles + Tailwind) and Google Fonts.
 *  - connect/frame-src allow Stripe so the payment Elements keep working.
 *  - If the inline bootstrap script in index.html changes, regenerate the sha256.
 */
const CSP = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  // Second hash: the marketing page's inline html.js bootstrap
  // (document.documentElement.classList.add('js')) — regenerate if it changes.
  "script-src 'self' 'sha256-3aDszuIcW79BhSuAMQ1r/1XG8+STG20nI13wmXCOXxY=' 'sha256-Du+OJKJSbdUgz5nrHeWWINvez6XKDDU/tyj/5c2uvwo=' https://js.stripe.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob: https:",
  "connect-src 'self' https://api.stripe.com https://api.x.ai wss://api.x.ai",
  "frame-src 'self' https://js.stripe.com https://hooks.stripe.com https://checkout.stripe.com",
  "form-action 'self'",
  'upgrade-insecure-requests',
].join('; ');

const SECURITY_HEADERS = {
  'Content-Security-Policy': CSP,
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
};

/** Return a copy of the response with SPA security headers applied. */
function withSecurityHeaders(response) {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    headers.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/**
 * True when the request carries an Engage session cookie (accessToken or
 * refreshToken, both httpOnly on path /). Logged-in users hitting the bare
 * /engage/ root must reach the SPA dashboard, not the marketing page.
 */
export function hasSessionCookie(cookieHeader) {
  return /(?:^|;\s*)(accessToken|refreshToken)=[^;]/.test(cookieHeader || '');
}

/**
 * True when this request should be answered with the static marketing page:
 * a GET/HEAD for exactly the /engage/ root with no session cookie.
 */
export function isMarketingRoot(pathname, method, cookieHeader) {
  return (
    pathname === `${PREFIX}/` &&
    (method === 'GET' || method === 'HEAD') &&
    !hasSessionCookie(cookieHeader)
  );
}

/**
 * Lead magnets live on the apex Pages site, not under /engage.
 * This worker owns /engage* before Pages _redirects run, so these
 * slugs must 301 here. Exact path + optional trailing slash only.
 *
 * @param {string} pathname
 * @param {string} [search] including the leading '?' when present
 * @returns {string | null} location path + query, or null if not a magnet
 */
const LEAD_MAGNETS = Object.freeze({
  'mtd-repricing': '/mtd-repricing/',
  'proposal-checklist': '/proposal-checklist/',
  'per-seat-tax': '/per-seat-tax/',
});

export function leadMagnetLocation(pathname, search = '') {
  const match = /^\/engage\/(mtd-repricing|proposal-checklist|per-seat-tax)\/?$/.exec(pathname);
  if (!match) return null;
  return `${LEAD_MAGNETS[match[1]]}${search}`;
}

/**
 * True for GET/HEAD of the guides index or a page under it.
 * /engage/guideship and other prefixes stay on the app.
 *
 * @param {string} pathname
 * @param {string} method
 */
export function isGuideRequest(pathname, method) {
  if (method !== 'GET' && method !== 'HEAD') return false;
  return pathname === `${PREFIX}/guides` || pathname.startsWith(`${PREFIX}/guides/`);
}

/**
 * Keep a Pages redirect on the host the visitor used.
 * Relative locations already resolve against that host; absolute locations
 * that point at pages.dev, the apex, or www are rewritten onto it.
 * Locations on any other host are returned unchanged.
 *
 * @param {string | null} location
 * @param {string} requestUrl
 * @returns {string | null}
 */
export function rewriteGuideRedirect(location, requestUrl) {
  if (!location) return location;
  let target;
  try {
    target = new URL(location, requestUrl);
  } catch {
    return location;
  }
  if (!GUIDE_REDIRECT_HOSTS.has(target.hostname)) return location;
  const incoming = new URL(requestUrl);
  target.protocol = incoming.protocol;
  target.host = incoming.host;
  return target.toString();
}

function stripPrefix(pathname) {
  if (pathname === PREFIX || pathname === `${PREFIX}/`) return '/';
  if (pathname.startsWith(`${PREFIX}/`)) return pathname.slice(PREFIX.length) || '/';
  return pathname;
}

function isStaticAsset(pathname) {
  return (
    pathname.startsWith(`${PREFIX}/assets/`) ||
    pathname.startsWith(`${PREFIX}/images/`) ||
    pathname === `${PREFIX}/favicon.ico` ||
    pathname === `${PREFIX}/robots.txt` ||
    pathname === `${PREFIX}/manifest.webmanifest`
  );
}

async function proxyRequest(request, upstreamBase, upstreamPath) {
  const incoming = new URL(request.url);
  const target = new URL(upstreamPath + incoming.search, upstreamBase);

  const headers = new Headers(request.headers);
  headers.set('Host', new URL(upstreamBase).host);
  headers.set('X-Forwarded-Host', incoming.host);
  headers.set('X-Forwarded-Proto', incoming.protocol.replace(':', ''));
  headers.set('X-Forwarded-Prefix', PREFIX);

  const init = {
    method: request.method,
    headers,
    redirect: 'manual',
  };

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    init.body = request.body;
  }

  const response = await fetch(target.toString(), init);
  const out = new Headers(response.headers);
  out.delete('content-encoding');

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: out,
  });
}

/**
 * GET/HEAD /engage/guides* from capstone-site Pages.
 * Every status is returned, including 404. Pages serves the site not-found
 * page for a missing guide. Falling through to the SPA would publish that
 * URL as HTTP 200. The guide ships its own inline module scripts, so this
 * response is streamed through with Pages' headers and without the Engage CSP.
 *
 * @param {Request} request
 * @returns {Promise<Response>}
 */
async function fetchGuide(request) {
  const incoming = new URL(request.url);
  const target = new URL(PAGES_UPSTREAM);
  target.pathname = incoming.pathname;
  target.search = incoming.search;

  const headers = new Headers(request.headers);
  headers.set('Host', target.host);
  headers.delete('cookie');
  headers.delete('authorization');

  const response = await fetch(target.toString(), {
    method: request.method,
    headers,
    redirect: 'manual',
    cache: 'no-store',
  });

  const out = new Headers(response.headers);
  out.delete('content-encoding');
  out.delete('content-length');
  if (REDIRECT_STATUSES.has(response.status)) {
    const location = out.get('Location');
    if (location) out.set('Location', rewriteGuideRedirect(location, request.url));
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: out,
  });
}

/**
 * @param {Request} request
 * @param {ExecutionContext} ctx
 * @param {() => Promise<Response>} fetchUpstream
 * @param {{ cacheControl: string, cacheKey?: Request }} policy
 */
async function serveCached(request, ctx, fetchUpstream, policy) {
  const cache = caches.default;
  const cacheKey = policy.cacheKey ?? request;

  if (request.method === 'GET') {
    const hit = await cache.match(cacheKey);
    if (hit) {
      const headers = new Headers(hit.headers);
      headers.set('X-Engage-Cache', 'HIT');
      for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
        headers.set(key, value);
      }
      return new Response(hit.body, { status: hit.status, headers });
    }
  }

  const upstream = await fetchUpstream();
  const headers = withCacheControl(upstream.headers, policy.cacheControl);
  headers.set('X-Engage-Cache', 'MISS');
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    headers.set(key, value);
  }

  const response = new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers,
  });

  if (request.method === 'GET' && upstream.ok) {
    ctx.waitUntil(cache.put(cacheKey, response.clone()));
  }

  return response;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const { pathname } = url;

    if (!pathname.startsWith(PREFIX)) {
      return new Response('Not found', { status: 404 });
    }

    // Dashboard-managed MAINTENANCE_MODE only. Do not declare it in wrangler
    // vars: a deploy would overwrite the dashboard value. Unset means off.
    if (isMaintenanceMode(env)) {
      return maintenanceResponse(pathname);
    }

    if (pathname === PREFIX) {
      return Response.redirect(`${url.origin}${PREFIX}/`, 301);
    }

    const magnet = leadMagnetLocation(pathname, url.search);
    if (magnet) {
      return Response.redirect(`${url.origin}${magnet}`, 301);
    }

    if (pathname === `${PREFIX}/ping` || pathname === `${PREFIX}/health`) {
      return proxyRequest(request, BACKEND_UPSTREAM, pathname.slice(PREFIX.length));
    }

    if (pathname.startsWith(`${PREFIX}/api/`)) {
      return proxyRequest(request, BACKEND_UPSTREAM, stripPrefix(pathname));
    }

    if (pathname.startsWith(`${PREFIX}/api`)) {
      return proxyRequest(request, BACKEND_UPSTREAM, '/api');
    }

    // Marketing page assets (never under /engage/assets/ — that path is the SPA's).
    if (pathname.startsWith(`${PREFIX}/site/`) && env.ASSETS) {
      const assetResp = await env.ASSETS.fetch(request);
      if (assetResp.ok) {
        const headers = new Headers(assetResp.headers);
        headers.set('Cache-Control', 'public, max-age=31536000, immutable');
        for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
          headers.set(key, value);
        }
        return new Response(assetResp.body, { status: assetResp.status, headers });
      }
    }

    // Anonymous visitors at the bare root get the marketing page; a session
    // cookie means the SPA dashboard lives here, so fall through to the SPA.
    // Deliberately NOT edge-cached: the response is cookie-dependent.
    if (isMarketingRoot(pathname, request.method, request.headers.get('Cookie')) && env.ASSETS) {
      const assetResp = await env.ASSETS.fetch(new URL(`${PREFIX}/index.html`, url.origin));
      if (assetResp.ok) {
        const headers = new Headers(assetResp.headers);
        headers.delete('content-length');
        headers.delete('content-encoding');
        headers.set('Cache-Control', 'no-cache');
        headers.set('X-Engage-Variant', 'marketing');
        headers.set('Content-Type', 'text/html; charset=utf-8');
        for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
          headers.set(key, value);
        }
        const html = await assetResp.text();
        const search = firstTouchSearch(url.search, request.headers.get('Referer'));
        const body = rewriteEngageRegisterLinks(html, search);
        return new Response(body, { status: assetResp.status, headers });
      }
    }

    const assetPolicy = cachePolicyForPath(pathname);
    if (assetPolicy.edge && pathname.startsWith(`${PREFIX}/assets/`)) {
      return serveCached(request, ctx, () => proxyRequest(request, FRONTEND_UPSTREAM, pathname), {
        cacheControl: assetPolicy.cacheControl,
      });
    }

    // Render static publish nests assets under /engage/ — preserve full path
    if (isStaticAsset(pathname)) {
      return withSecurityHeaders(await proxyRequest(request, FRONTEND_UPSTREAM, pathname));
    }

    // Published guides live on capstone-site. A missing slug is the Pages 404
    // (the site not-found page), not the Engage SPA shell.
    if (isGuideRequest(pathname, request.method)) {
      return fetchGuide(request);
    }

    // SPA fallback — nested /engage/index.html on Render
    if (request.method === 'GET' || request.method === 'HEAD') {
      const spaPolicy = cachePolicyForPath(pathname, { spaFallback: true });
      if (spaPolicy.edge && request.method === 'GET') {
        return serveCached(
          request,
          ctx,
          () => proxyRequest(request, FRONTEND_UPSTREAM, `${PREFIX}/index.html` + url.search),
          {
            cacheControl: spaPolicy.cacheControl,
            cacheKey: spaIndexCacheKey(request),
          }
        );
      }

      const upstream = await proxyRequest(
        request,
        FRONTEND_UPSTREAM,
        `${PREFIX}/index.html` + url.search
      );
      if (spaPolicy.cacheControl) {
        const headers = withCacheControl(upstream.headers, spaPolicy.cacheControl);
        for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
          headers.set(key, value);
        }
        return new Response(upstream.body, {
          status: upstream.status,
          statusText: upstream.statusText,
          headers,
        });
      }
      return withSecurityHeaders(upstream);
    }

    return withSecurityHeaders(
      await proxyRequest(request, FRONTEND_UPSTREAM, stripPrefix(pathname))
    );
  },
};
