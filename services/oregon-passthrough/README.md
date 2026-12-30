# Oregon pass-through

This service keeps older Engage mobile builds working after the API moves away from Render Oregon. Those builds call `https://engage-backend-e1ue.onrender.com` directly (see `frontend/.env.capacitor`). After cutover, that Oregon web service runs this proxy instead of the Engage app.

Each request is forwarded to `https://capstonesoftware.co.uk/engage` plus the original path and query string. The method and raw body are unchanged. Upstream status, headers and body are returned as received, including `Set-Cookie` and CORS. Redirects from upstream are passed back and are not followed.

The proxy uses Node 20 and the standard library only. It has no database, no background jobs, and it does not read `DATABASE_URL`, `ENCRYPTION_KEY`, JWT secrets or other app keys.

## Local use

```sh
cd services/oregon-passthrough
npm start
npm test
```

`GET /healthz` returns 200 from this process and is the Render health check path. It still returns 200 when `MAINTENANCE_MODE=on`, so Render can deploy the pass-through while every other path returns 503 with `Retry-After: 600`.

Logs contain only the method, the path without the query string, the status and the duration. Headers, bodies and IP addresses are not logged.

## Render settings at cutover

Apply these on the existing Oregon web service `engage-backend` (`engage-backend-e1ue`) only when the new backend is already serving `https://capstonesoftware.co.uk/engage`. This repository change does not deploy or alter any Render service.

| Setting           | Value                         |
| ----------------- | ----------------------------- |
| Root Directory    | `services/oregon-passthrough` |
| Runtime           | Node                          |
| Build Command     | `npm install`                 |
| Start Command     | `npm start`                   |
| Health Check Path | `/healthz`                    |

Keep `NODE_VERSION` on 20.x. Render already sets `PORT`. Leave auto-deploy off.

Set `MAINTENANCE_MODE` to `on` for the deploy. Every path except `/healthz` then returns 503 with `Retry-After: 600`. Switch `MAINTENANCE_MODE` to `off` only when the Frankfurt backend is verified.

### Environment variables to remove

Remove every current app variable from the Oregon service. The proxy does not use them.

- `ACCOUNTFLOW_API_KEY`
- `ACCOUNTFLOW_BASE_URL`
- `ACCOUNTFLOW_MESH_INBOUND_SECRET`
- `ADMIN_SECRET_KEY`
- `ALLOW_PUBLIC_REGISTER`
- `ALLOW_PUBLIC_TENANT_SIGNUP`
- `API_URL`
- `AUTH_COOKIE_PATH`
- `CLOUDFLARE_ACCOUNT_ID`
- `COMPANIES_HOUSE_API_KEY`
- `DATABASE_URL`
- `DEFAULT_TENANT_SUBDOMAIN`
- `EMAIL_DEFAULT_REPLY_TO_FALLBACK`
- `EMAIL_FROM_ADDRESS`
- `EMAIL_FROM_NAME`
- `EMAIL_PLATFORM_FROM`
- `EMAIL_PLATFORM_FROM_NAME`
- `EMAIL_WORKER_SECRET`
- `EMAIL_WORKER_URL`
- `ENCRYPTION_KEY`
- `ENGAGE_PLATFORM_FEE_BPS`
- `ENGAGE_PROCESSOR_MARKUP_BPS`
- `ENGAGE_PROCESSOR_MARKUP_FIXED_PENCE`
- `ENGAGE_STRIPE_PROCESSOR_BPS`
- `ENGAGE_STRIPE_PROCESSOR_FIXED_PENCE`
- `FRONTEND_URL`
- `JWT_EXPIRES_IN`
- `JWT_REFRESH_EXPIRES_IN`
- `JWT_REFRESH_SECRET`
- `JWT_SECRET`
- `MAILBOX_SYNC_INTERVAL_MS`
- `MAX_FILE_SIZE`
- `MICROSOFT_CLIENT_ID`
- `MICROSOFT_CLIENT_SECRET`
- `OAUTH_STATE_SECRET`
- `QUICKBOOKS_REDIRECT_URI`
- `QUICKBOOKS_SANDBOX`
- `R2_ACCESS_KEY_ID`
- `R2_ACCOUNT_ID`
- `R2_BUCKET`
- `R2_SECRET_ACCESS_KEY`
- `REVOLUT_API_PUBLIC_KEY`
- `REVOLUT_API_SECRET_KEY`
- `REVOLUT_API_URL`
- `REVOLUT_BILLING_RESTART`
- `REVOLUT_BUSINESS_API_URL`
- `REVOLUT_WEBHOOK_SECRET`
- `SMTP_HOST`
- `SMTP_PORT`
- `STRIPE_CONNECT_ACCOUNT_WEBHOOK_SECRET`
- `STRIPE_CONNECT_WEBHOOK_SECRET`
- `STRIPE_ENTERPRISE_ANNUAL_PRICE_ID`
- `STRIPE_ENTERPRISE_PRICE_ID`
- `STRIPE_PROFESSIONAL_ANNUAL_PRICE_ID`
- `STRIPE_PROFESSIONAL_PRICE_ID`
- `STRIPE_PUBLISHABLE_KEY`
- `STRIPE_SECRET_KEY`
- `STRIPE_STARTER_ANNUAL_PRICE_ID`
- `STRIPE_STARTER_PRICE_ID`
- `STRIPE_WEBHOOK_SECRET`
- `SUPERADMIN_API_KEY`
- `SUPERADMIN_APP_KEY`
- `SUPERADMIN_URL`
- `SUPERADMIN_WEBHOOK_SECRET`
- `UPLOADS_BACKEND`
- `UPLOADS_DIR`
- `UPLOAD_DIR`
- `XAI_API_KEY`
- `XAI_MODEL`
- `XERO_CLIENT_ID`
- `XERO_CLIENT_SECRET`
- `XERO_REDIRECT_URI`

`NODE_ENV` can also be removed. The proxy ignores it.

## Cutover order

1. Before the switch, save the Oregon service's current environment settings into the operator's secure store, using the Render dashboard environment export or the Render API env-vars list. Never put those values in the repo, a file or chat.
2. Point the Cloudflare worker away from this Oregon host. The worker currently sends `/engage/api` to `engage-backend-e1ue.onrender.com`. If that remains after Oregon starts proxying to `/engage`, requests loop.
3. Apply the Render settings above on `engage-backend`, set `MAINTENANCE_MODE=on`, and deploy this folder.
4. Check `GET https://engage-backend-e1ue.onrender.com/healthz` returns 200.
5. Verify the Frankfurt backend is serving `https://capstonesoftware.co.uk/engage`.
6. Set `MAINTENANCE_MODE` to `off`, then confirm a sample API path such as `/api/auth/me` reaches the new backend.

Passing QA is a prerequisite before this is deployed.

## Rollback

To put the Oregon service back to the Engage app, restore these settings on `engage-backend`:

| Setting           | Value                                                     |
| ----------------- | --------------------------------------------------------- |
| Root Directory    | leave blank (repository root)                             |
| Build Command     | `npm ci && npm run build:shared && npm run build:backend` |
| Start Command     | `cd backend && npm start`                                 |
| Health Check Path | `/health`                                                 |

Restore the environment variables from the operator's secure store, where they were saved before the switch from the Render dashboard environment export or the Render API env-vars list. Never write those values to the repo, a file or chat.

For the data side, follow the Engage move runbook, database rollback.

Remove `MAINTENANCE_MODE` after the original Engage settings are restored. Redeploy the previous Engage backend commit after the settings are restored.
