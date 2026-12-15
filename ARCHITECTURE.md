# SCRENNER Architecture

SCRENNER is a local-first, zero-trust web screenshot studio and responsive viewport workbench. It runs either as a standalone Windows desktop executable (via Electron + `electron-builder`) or as a local loopback web studio (Express + Vite/React).

---

## System Topology & Module Boundaries

```text
+-------------------------------------------------------------------+
| Electron Desktop Shell (electron/main.ts, electron/preload.cts)   |
|  - Sets userData & PLAYWRIGHT_BROWSERS_PATH before server import  |
|  - Spawns startServer({ port: 0, writeBootstrapFile: false })     |
|  - Opens sandboxed BrowserWindow -> in-memory bootstrapUrl        |
+---------------------------------+---------------------------------+
                                  | Loopback HTTP (127.0.0.1:<port>)
                                  v
+-------------------------------------------------------------------+
| Express Server & Zero-Trust Layer (server/app.ts, server/security)|
|  - hostHeaderGuard, originGuard, securityHeadersMiddleware        |
|  - LocalAuthManager (HttpOnly/SameSite=Strict + timingSafeEqual)  |
|  - RateLimiters (auth, capture, jobPoll, jobCancel, crawl, zip)   |
|  - Zod schemas (shared/schemas.ts) + path traversal guards        |
+----------------+--------------------------------+-----------------+
                 |                                |
                 v                                v
+---------------------------------+  +------------------------------+
| Capture & Crawl Engine          |  | SQLite Persistence           |
| (server/engine/)                |  | (server/db/database.ts)      |
|  - CaptureEngine                |  |  - node:sqlite DatabaseSync  |
|  - CaptureJobManager            |  |  - captures, custom_presets, |
|  - SandboxCompositor            |  |    security_events tables    |
|  - regionAndCrawl helpers       |  +------------------------------+
|  - urlGuard + ssrfTransport     |
+---------------------------------+
```

### 1. `shared/` — Shared Contracts & Device Catalog
- **`shared/devices.ts`**: Defines `DeviceCategory` (`foldable`, `mobile`, `tablet`, `laptop`, `desktop`, `tv-social`), `FoldConfig`, `DevicePreset`, `DevicePack`, `CATEGORY_LABELS`, **27** built-in `DEVICE_PRESETS` (including `iphone-fold-unfolded` at `780x844` and `iphone-fold-cover` at `390x844`), and **4** `DEVICE_PACKS` (`core-responsive`, `foldable-suite`, `all-breakpoints`, `social-showcase`).
- **`shared/schemas.ts`**: Canonical Zod schemas and TypeScript types shared across backend routes and frontend client (`CaptureModeSchema`, `ImageFormatSchema`, `OrientationSchema`, `ColorSchemeSchema`, `ClipRectSchema`, `CaptureRequestSchema`, `CaptureJobRequestSchema`, `InspectRequestSchema`, `CrawlRequestSchema`, `BatchExportRequestSchema`, `CreateCustomPresetSchema`, plus prototype-pollution guards on `deviceOrientations`).

### 2. `server/` — Backend API, Security, Persistence & Capture Engine
- **`server/config.ts`**: Resolves `AppConfig` (`host: '127.0.0.1'`, `port`, `devClientPort`, `dataDir`, `capturesDir`, `dbPath`, `tokenFilePath`, `clientDistDir`, `browserExecutablePath`, `maxConcurrentCaptures`, `maxCapturePixelArea`, `navigationTimeoutMs`, `isProduction`) and `getAllowedAppPorts()`.
- **`server/index.ts`**: CLI entrypoint (`isMainModule()`) that invokes `startServer({ writeBootstrapFile: true, quietSecrets: false })` and handles `SIGINT`/`SIGTERM` shutdown.
- **`server/app.ts`**: Constructs the Express app (`createApp(config)`), wires security middlewares, auth endpoints (`/api/auth/status`, `/auth/bootstrap`, `/api/auth/unlock`, `/api/auth/rotate`, `/api/auth/logout`), device/capture/inspect/crawl/job/export/security endpoints, static serving of `dist-client/`, and `startServer(options)`.
- **`server/db/database.ts`**: Wraps Node's built-in `node:sqlite` (`DatabaseSync`) with WAL mode, `busy_timeout = 5000`, foreign/check constraints, indexed queries for paginated captures (`limit`, `offset`, `category`, `search`), `custom_presets`, and `security_events` audit logs.
- **`server/security/`**:
  - `urlGuard.ts`: Validates `http:`/`https:` schemes, blocks embedded credentials and internal metadata domains, resolves DNS (`dns.lookup(..., { all: true, verbatim: true })`), and runs `classifyIp()` across IPv4/IPv6 private, CGNAT, IMDS, multicast, and IPv6 transition/tunnel ranges (`::ffff:0:0/96`, `::/96`, `64:ff9b::/96`, `64:ff9b:1::/48`, `2001::/32`, `2002::/16`, `fec0::/10`, `100::/64`, `fc00::/7`, `ff00::/8`), enforces explicit `allowLocalhost` opt-in, blocks mixed public/loopback DNS answers, and blocks SCRENNER's own loopback port(s).
  - `ssrfTransport.ts`: Implements `createPinnedLookup()` and `executePinnedHttpRequest()` to pin DNS resolutions per hop, re-validate every `30x` redirect through `validateTargetUrl` (up to 10 hops), strip cross-origin `Authorization`/`Proxy-Authorization`/`Cookie` headers, enforce RFC 9110 redirect method changes, and cap compressed/decompressed response bodies at 32 MB.
  - `middleware.ts`: `securityHeadersMiddleware`, `hostHeaderGuard`, `originGuard`, `requireAuthMiddleware`, bounded LRU+TTL `createRateLimiters` (`auth`, `capture`, `jobPoll`, `jobCancel`, `crawl`, `exportZip`), and `resolveSafeCaptureFilePath` (`SAFE_FILENAME_REGEX`).
  - `auth.ts`: `LocalAuthManager` managing 24-byte `unlockToken` (stored with `0o600` permissions at `config.tokenFilePath`), single-use 5-minute `bootstrapToken`, 12-hour sessions, and constant-time `crypto.timingSafeEqual` comparisons.
- **`server/engine/`**:
  - `captureEngine.ts`: `CaptureEngine` managing 5-tier Playwright browser discovery (`discoverBrowserExecutable`), sandboxed per-capture contexts (pinned HTTP routing, WebSocket close `1008`, `serviceWorkers: 'block'`, `acceptDownloads: false`, optional tracker blocking), viewport/fullpage/selector/clip capture, DOM inspection, and same-origin SPA-aware crawling.
  - `captureJobs.ts`: `CaptureJobManager` managing cancellable async multi-device/multi-URL batch jobs (`POST /api/capture/jobs`, `GET /api/capture/jobs/:id`, `DELETE /api/capture/jobs/:id`) with `AbortController` propagation and bounded concurrency.
  - `compositor.ts`: `SandboxCompositor` executing offline, network-blocked Canvas2D rendering for architectural studio frames, foldable hinge crease overlays (`resolveEffectiveFoldConfig`), device orientation rotation (`resolveEffectiveOrientation`), and pixel-budget scaling (`MAX_CANVAS_SIDE_PX = 16_384`, `MAX_WEBP_SIDE_PX = 16_383`).
  - `regionAndCrawl.ts`: Pure/testable helpers for PDF page planning (`resolvePdfPagePlan`), selector clip computation (`computeSelectorClipRect`), DOM landmark extraction (`evaluatePageInspection`, `buildUniqueSelector`), and crawl URL canonicalization (`canonicalizeCrawlUrl`).

### 3. `client/` — React 19 + Tailwind CSS v4 + GSAP Frontend
- **`client/index.html`**: Root HTML entry defining the unified **SCRENNER — Responsive Web Capture Studio** title, metadata, and icon links.
- **`client/src/App.tsx`**: Top-level studio shell managing auth state, persistent URL normalization (`normalizeUrlInput`), workspace tabs (`Studio`, `Region`, `Full Site`, `Gallery`, `Security`), async job polling/cancellation, and GSAP transitions (`useGSAP`, `prefers-reduced-motion` aware).
- **`client/src/lib/api.ts`**: Typed `ApiClient` handling CSRF headers, `401` session expiration transitions, capture job polling, ZIP blob downloads (`triggerBlobDownload`), and human-friendly error mapping (`ApiError`).
- **`client/src/index.css`**: Design system tokens (solid architectural light/dark surfaces, WCAG AA contrast, zero glassmorphism, zero AI pill badges, and zero multi-color AI gradients).
- **`client/src/components/`**:
  - `UnlockScreen.tsx`: Local session unlock UI for manual browser access.
  - `ResponsiveMediaBar.tsx`: Category tabs, 4 preset packs, 27 built-in presets, per-device orientation toggles, and custom SQLite preset creator/manager.
  - `DeviceSilhouette.tsx` & `ViewportSchematic.tsx`: Live visual device schematic and fold-axis preview.
  - `RegionPicker.tsx`: Interactive `DOM Snap` landmark list + `Free Crop` pixel marquee crop selector.
  - `SiteCrawlerPanel.tsx`: Same-origin crawler configuration, discovered page list, and multi-device batch capture launcher.
  - `GalleryPanel.tsx`: Paginated SQLite capture grid, Responsive Compare view, Lightbox with SHA-256 checksum, ZIP export, and Delete/Purge confirmation dialogs.
  - `SecurityCenter.tsx`: Runtime security posture inspection, token rotation, session logout, and SSRF/security audit event log.

### 4. `electron/`, `packaging/`, `scripts/` — Desktop Shell & Windows Build Pipeline
- **`electron/main.ts`** & **`tsconfig.electron.json`**: Hardened Electron main process (`app.requestSingleInstanceLock()`, `Menu.setApplicationMenu(null)`, permission request/check denials, loopback-only `will-navigate`/`will-redirect`/`will-attach-webview`/`setWindowOpenHandler`, `SCRENNER_SMOKE_TEST=1` verification mode). Compiles via isolated `tsconfig.electron.json` to `dist-electron/main.js` without bundling `server/`.
- **`electron/preload.cts`**: Compiles to CommonJS `dist-electron/preload.cjs` (required for `sandbox: true` under `"type": "module"`). Exposes only frozen `window.scrennerDesktop = { isDesktop: true, platform: process.platform }`.
- **`packaging/electron-builder.yml`** & **`packaging/icons/`**: Configures `com.screnner.studio` (`SCRENNER`), unified `.svg`/`.png`/`.ico` brand icons, `asar.unpack` for `playwright` and `playwright-core`, `extraResources` for `packaging/playwright-browsers` and `packaging/icons/icon.ico`, `win.sign: false`, and x64 `nsis` (`SCRENNER-Setup-${version}.${ext}`) + `portable` (`SCRENNER-Portable-${version}.${ext}`) targets in `release/`.
- **`scripts/`**:
  - `prepare-browser-runtime.mjs`: Reads `chromium-headless-shell` revision from `node_modules/playwright-core/browsers.json`, ensures it is installed, and stages it to `packaging/playwright-browsers/`.
  - `package-win.mjs`: Verifies build artifacts (invoking `prepackage:win` if missing), runs `electron-builder` with `CSC_IDENTITY_AUTO_DISCOVERY=false`, and checks `.exe` outputs in `release/`.
  - `smoke-exe.mjs`: Runs `tests/packaging/releaseArtifacts.test.ts` with `SCRENNER_REQUIRE_EXE_ARTIFACTS=1`.

### 5. `tests/` — Automated Verification Suite
- **Vitest (`tests/**/*.test.ts`)**: Root security/engine tests (`urlGuard.test.ts`, `securityApi.test.ts`, `captureEngine.e2e.test.ts`), `tests/server/*`, `tests/ui/*`, and `tests/packaging/*`.
- **Opaque-Box E2E Suite (`tests/e2e-suite/`, `playwright.e2e.config.ts`)**: Tier 1-4 Playwright end-to-end tests covering full workspace workflows.

---

## Zero-Trust Boundary, Packaged Runtime & Browser Discovery

### Pre-Import Ordering in Electron (`electron/main.ts`)
1. `resolveDataDirectory()` selects `SCRENNER_DATA_DIR` (if set), an isolated temp dir (in `SCRENNER_SMOKE_TEST=1`), `%LOCALAPPDATA%\SCRENNER` (when packaged on Windows via `app.isPackaged`), or `.screnner` in the working directory (when running unpackaged from source).
2. `app.setPath('userData', ...)` is set before `app.whenReady()` and `SCRENNER_PACKAGED=1` is set when packaged or smoke-testing.
3. `configureBundledBrowserPath()` **must** set `process.env.PLAYWRIGHT_BROWSERS_PATH` (pointing to `resources/playwright-browsers` or `packaging/playwright-browsers`) **before** dynamically importing `dist-server/server/index.js`, because `playwright-core` caches `PLAYWRIGHT_BROWSERS_PATH` at module load time.
4. `startServer({ port: 0, dataDir, isProduction: true, writeBootstrapFile: false, quietSecrets: true })` binds an ephemeral `127.0.0.1` port and returns `started.bootstrapUrl` strictly in memory. Electron loads it via `BrowserWindow.loadURL(started.bootstrapUrl)` without writing a bootstrap file or logging unlock secrets to stdout.

### 5-Tier Browser Discovery (`discoverBrowserExecutable` in `server/engine/captureEngine.ts`)
1. **Tier 1 — Explicit Override:** `config.browserExecutablePath` or `SCRENNER_BROWSER_PATH`.
2. **Tier 2 — Playwright Managed / Bundled Runtime:** `PLAYWRIGHT_BROWSERS_PATH` (`chromium_headless_shell-*` / `chromium-*`), `chromium.executablePath()`, and the OS Playwright cache (e.g., `%LOCALAPPDATA%\ms-playwright`).
3. **Tier 3 — Windows Registry App Paths:** `HKLM`/`HKCU` `App Paths\msedge.exe` and `App Paths\chrome.exe`.
4. **Tier 4 — Windows EdgeCore:** `Microsoft\EdgeCore\<version>\msedge.exe` under `Program Files (x86)` / `Program Files`.
5. **Tier 5 — Standard OS Install Paths:** System Chrome/Edge/Chromium paths on Windows, macOS, and Linux.

---

## Contributor Upgrade Guide

### 1. Adding a New Built-In Device Preset or Category
1. **Define the preset or pack**: Edit `shared/devices.ts` and add a `DevicePreset` entry to `DEVICE_PRESETS` (or a `DevicePack` entry to `DEVICE_PACKS`). Keep `id` lowercase kebab-case matching `/^[a-z0-9-]+$/`.
2. **Categories (if adding a new `DeviceCategory`)**: Update `DeviceCategory` and `CATEGORY_LABELS` in `shared/devices.ts`, the `category` enum in `CreateCustomPresetSchema` (`shared/schemas.ts`), the `category` filter enum in `ListCapturesQuerySchema` (`server/app.ts`), and the `category` `CHECK` constraint in `server/db/database.ts`.
3. **UI verification**: Confirm `client/src/components/ResponsiveMediaBar.tsx` and `DeviceSilhouette.tsx` render the preset specs and foldable hinge geometry cleanly without overflow.
4. **Tests**: Update or add assertions in `tests/server/compositorAndRegion.test.ts` and `tests/ui/m2b.studioShell.test.ts`.

### 2. Adding a New Capture Mode or Output Format
1. **Shared schema**: Add the new literal to `CaptureModeSchema` or `ImageFormatSchema` in `shared/schemas.ts`.
2. **Database persistence**: Update the `mode` or `format` `CHECK` constraint (and any migration logic) in `server/db/database.ts`.
3. **Security & filename allowlist**: Update `SAFE_FILENAME_REGEX` in `server/security/middleware.ts` if adding a new file extension, and keep `resolveSafeCaptureFilePath` strict.
4. **API & mime handling**: Update download/inline content-type mapping and ZIP filename/manifest handling in `server/app.ts`.
5. **Capture & compositing**: Implement capture execution in `server/engine/captureEngine.ts`, framing/encoding rules in `server/engine/compositor.ts`, and helper math in `server/engine/regionAndCrawl.ts`.
6. **Frontend UI**: Expose the option in `client/src/App.tsx` (selector controls + preview/download state) and `client/src/components/GalleryPanel.tsx` (lightbox/preview handling).
7. **Tests**: Add server/compositor unit tests in `tests/server/compositorAndRegion.test.ts`, engine E2E tests in `tests/captureEngine.e2e.test.ts`, and UI tests in `tests/ui/`.

### 3. Adding a New UI Workspace Panel / Tab
1. **Create the component**: Add `client/src/components/<NewPanel>.tsx` using existing solid surface tokens from `client/src/index.css` (no `backdrop-blur`, no multi-color gradients, no AI pill badges, no emojis), semantic HTML, WCAG AA contrast, and explicit `loading`, `empty`, `success`, and `error` states.
2. **Wire API client methods**: Add typed request/response wrappers in `client/src/lib/api.ts` (if new endpoints are required, validate payloads with Zod and enforce `requireAuthMiddleware` + rate limits in `server/app.ts`).
3. **Register the workspace tab**: Add the tab ID and metadata to `ActiveTab` and `WORKSPACE_TABS` in `client/src/App.tsx`, bind `role="tab"` / `aria-selected` / `aria-controls`, and render the panel conditionally inside `<main>`.
4. **Tests**: Add keyboard navigation, accessibility, and state-transition tests under `tests/ui/`.
