# Capstone Engage compliance notes

This file records product controls that affect ISO 27001 and SOC 2 evidence.
It describes what the application does. It is not an internal incident log.

## Phone and installable web app

Capstone Engage is served at `https://capstonesoftware.co.uk/engage/`.
The web app can be installed as a Progressive Web App. The native iOS and
Android shells remain a separate distribution path.

### Service worker scope

- The manifest and service worker are scoped to the Engage base path
  (`/` locally, `/engage/` in production).
- The worker caches the static shell, hashed build assets, and public icons.
- Navigation requests use the network first. A cached `index.html` is only an
  offline fallback for the empty SPA shell.

### Data that is never cached

The service worker does not store:

- `/api/` responses, including authentication, clients, proposals, and jobs
- `/uploads/` files
- MCP or realtime endpoints
- Requests that carry an `Authorization` header
- Responses marked `Cache-Control: private` or `no-store`

Signed-in practice data and client signing sessions stay on the network.

The Engage scope cache is cleared when the shell version changes and when a
practice user signs out. Client-facing pages do not offer an app install.

### Native Android backup

The Android shell sets `android:allowBackup="false"` so practice session
material is not copied into device cloud backups.

## Contact

Public product footers include Capstone Software Ltd and 01327 228522.
