/**
 * Planned-maintenance gate for /engage.
 *
 * MAINTENANCE_MODE is read from env only. It must be set in the Cloudflare
 * dashboard as a variable or secret. Do not declare it in wrangler vars:
 * a deploy would overwrite or delete the dashboard value. Secrets are never
 * removed by a deploy. keep_vars in wrangler.jsonc keeps dashboard variables
 * across deploys. Only the value "on" (any case, surrounding space ignored)
 * enables the gate. Unset, empty, "off", and any other value leave routing
 * unchanged.
 */

export const MAINTENANCE_RETRY_AFTER = '600';
export const MAINTENANCE_CACHE_CONTROL = 'no-store';
export const MAINTENANCE_API_BODY = '{"error":"maintenance"}';
export const MAINTENANCE_PAGE_MESSAGE =
  'Engage is briefly offline for planned maintenance. Please try again in a few minutes.';

const MAINTENANCE_PAGE_HTML = `<!DOCTYPE html>
<html lang="en-GB">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Engage maintenance</title>
</head>
<body>
  <p>${MAINTENANCE_PAGE_MESSAGE}</p>
</body>
</html>
`;

/**
 * @param {{ MAINTENANCE_MODE?: string } | null | undefined} env
 * @returns {boolean}
 */
export function isMaintenanceMode(env) {
  return (
    String(env?.MAINTENANCE_MODE ?? '')
      .trim()
      .toLowerCase() === 'on'
  );
}

/**
 * API paths under /engage return JSON during maintenance. Everything else
 * under /engage is treated as a page request.
 *
 * @param {string} pathname
 * @returns {boolean}
 */
export function isEngageApiPath(pathname) {
  return pathname === '/engage/api' || pathname.startsWith('/engage/api/');
}

/**
 * 503 response for a maintenance window. Never cached.
 *
 * @param {string} pathname
 * @returns {Response}
 */
export function maintenanceResponse(pathname) {
  const headers = {
    'Retry-After': MAINTENANCE_RETRY_AFTER,
    'Cache-Control': MAINTENANCE_CACHE_CONTROL,
  };

  if (isEngageApiPath(pathname)) {
    return new Response(MAINTENANCE_API_BODY, {
      status: 503,
      headers: {
        ...headers,
        'Content-Type': 'application/json; charset=utf-8',
      },
    });
  }

  return new Response(MAINTENANCE_PAGE_HTML, {
    status: 503,
    headers: {
      ...headers,
      'Content-Type': 'text/html; charset=utf-8',
    },
  });
}
