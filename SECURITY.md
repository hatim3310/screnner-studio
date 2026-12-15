# Security Policy & Threat Model

**SCRENNER** is engineered with a zero-trust architecture for both local web-studio execution and packaged Windows desktop distribution. Because the capture engine renders arbitrary external URLs inside headless Chromium while running on the user's machine, every layer assumes untrusted web content and untrusted cross-origin browser requests.

---

## Supported Versions

| Version | Supported | Notes |
|---------|-----------|-------|
| `1.0.x` | Yes | Current active release series (Windows `.exe` and source) |
| `< 1.0.0` | No | Pre-release drafts are unsupported |

---

## Reporting a Vulnerability

Please **do not** open public GitHub Issues for undisclosed security vulnerabilities.

Instead, report vulnerabilities privately through GitHub Security Advisories:

- **Open a Private Advisory:** [https://github.com/hatim3310/screnner-studio/security/advisories/new](https://github.com/hatim3310/screnner-studio/security/advisories/new)
- **All Security Advisories:** [https://github.com/hatim3310/screnner-studio/security/advisories](https://github.com/hatim3310/screnner-studio/security/advisories)

When submitting a report, please include:
1. A clear description of the vulnerability and affected module(s) (`server/security/`, `electron/`, `server/engine/`, `client/`).
2. Minimal reproduction steps or a proof-of-concept payload.
3. Assessment of potential impact (e.g., SSRF bypass, DNS rebinding, CSRF/auth bypass, Electron sandbox escape, path traversal).

We aim to acknowledge reports within 48 hours and coordinate a fix and advisory before public disclosure.

---

## Zero-Trust Architecture & Implemented Controls

### 1. Network Binding & DNS-Rebinding Protection
- **Loopback-Only Binding (`server/config.ts`, `server/app.ts`)**: The Express HTTP server binds exclusively to `127.0.0.1` (`port: 0` ephemeral port in Electron; `4177` with ephemeral fallback in local CLI mode), preventing LAN/Wi-Fi exposure.
- **Host Header Guard (`server/security/middleware.ts`)**: `hostHeaderGuard` accepts only `127.0.0.1[:port]` and `localhost[:port]` matching active server ports (`devClientPort` `5173` is permitted **only** when `!config.isProduction`). Forged `Host` headers return `403 HOST_NOT_ALLOWED` and log a `DNS_REBINDING_HOST_BLOCKED` audit event.
- **Origin & Fetch Metadata Guard (`server/security/middleware.ts`)**: `originGuard` rejects mutating requests (`POST`, `PUT`, `PATCH`, `DELETE`) with non-`same-origin`/`none` `Sec-Fetch-Site` headers (`403 CROSS_SITE_BLOCKED`) or mismatched `Origin` headers (`403 ORIGIN_BLOCKED`).

### 2. Authentication, CSRF & Rate Limiting
- **Session & Token Management (`server/security/auth.ts`, `server/app.ts`)**:
  - Uses 24-byte `unlockToken` (persisted at `0o600` in the configured data directory), 32-byte single-use `bootstrapToken` (5-minute TTL), and 12-hour `ActiveSession` state (`32`-byte session ID, `24`-byte CSRF token).
  - Session cookie (`screnner_sid`) is issued with `httpOnly: true` and `sameSite: 'strict'`.
  - All mutations require `requireAuthMiddleware` plus constant-time (`crypto.timingSafeEqual`) `X-CSRF-Token` verification.
- **Bounded Rate Limiters (`server/security/middleware.ts`)**: `createRateLimiters` bounds memory (`maxTrackedKeys: 1000`, LRU eviction + lazy TTL pruning) across 6 buckets: `auth` (`20/min`), `capture` (`30/min`), `jobPoll` (`240/min`), `jobCancel` (`60/min`), `crawl` (`10/min`), and `exportZip` (`15/min`).

### 3. Input Sanitization, Headers & File Storage Isolation
- **Strict Validation (`shared/schemas.ts`, `server/app.ts`)**: All request bodies and query parameters are validated with Zod, including explicit prototype-pollution key rejection (`__proto__`, `constructor`, `prototype`) in `deviceOrientations`. JSON request bodies are capped at `512kb`.
- **Hardened HTTP Headers (`server/security/middleware.ts`)**: Disables `X-Powered-By` and enforces strict CSP (`default-src 'self'`, `script-src 'self'` in production, `object-src 'none'`, `frame-src 'none'`, `frame-ancestors 'none'`, `connect-src 'self'`, `media-src 'none'`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`, and `Cache-Control: no-store`.
- **Path-Traversal Prevention**: Capture IDs require UUIDv4 format, stored filenames match a strict allowlist regex (`SAFE_FILENAME_REGEX`), and `resolveSafeCaptureFilePath` verifies resolved paths remain strictly inside `config.capturesDir`.

### 4. SSRF Firewall & Sandboxed Browser Contexts
- **URL & IP Firewall (`server/security/urlGuard.ts`)**:
  - Permits only `http:` and `https:` URLs without embedded credentials (`username:password`).
  - Blocks cloud metadata hostnames and `.internal` suffixes, resolves DNS (`dns.lookup(..., { all: true, verbatim: true })`), and rejects RFC1918 private networks, CGNAT (`100.64.0.0/10`), link-local/IMDS (`169.254.0.0/16`, `100.100.100.200`, `fd00:ec2::254`, `fe80::/10`), multicast/reserved blocks, and IPv6 transition/tunnel ranges (`::ffff:0:0/96`, `::/96`, `::ffff:0:0:0/96`, `64:ff9b::/96`, `64:ff9b:1::/48`, `2001::/32`, `2001:db8::/32`, `2002::/16`, `fec0::/10`, `fc00::/7`, `ff00::/8`, `100::/64`).
  - Rejects mixed loopback+public DNS results (`SSRF_MIXED_IP_BLOCKED`), requires explicit `allowLocalhost: true` opt-in for loopback targets, and blocks SCRENNER's own loopback port(s) (`SELF_PORT_BLOCKED`).
- **DNS Pinning & Redirect Re-Validation (`server/security/ssrfTransport.ts`)**:
  - `executePinnedHttpRequest` and `createPinnedLookup` pin the validated IP address to the underlying TCP/TLS socket to eliminate DNS-rebinding TOCTOU races.
  - Every `30x` redirect (up to 10 hops) is re-validated through `validateTargetUrl`, cross-origin redirects strip `Authorization`/`Proxy-Authorization`/`Cookie` headers, and compressed/decompressed responses are capped at 32 MB.
- **Playwright Browser Isolation (`server/engine/captureEngine.ts`, `server/engine/compositor.ts`)**:
  - Creates a fresh ephemeral browser context per capture with `serviceWorkers: 'block'`, `acceptDownloads: false`, `bypassCSP: false`, WebSockets closed (`1008`), and all HTTP(S) sub-requests routed through `executePinnedHttpRequest`.
  - `SandboxCompositor` executes framing and fold-crease rendering inside an isolated, network-blocked browser context.

### 5. Hardened Electron Desktop Shell & Local Data Isolation
- **Sandboxed Renderer (`electron/main.ts`, `electron/preload.cts`)**:
  - Enforces `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`, `allowRunningInsecureContent: false`, `experimentalFeatures: false`, and disables DevTools in packaged/smoke builds.
  - Removes the application menu (`Menu.setApplicationMenu(null)`), denies all browser permission requests/checks (`setPermissionRequestHandler` and `setPermissionCheckHandler`), locks `will-navigate`, `will-redirect`, `will-attach-webview`, and `setWindowOpenHandler` strictly to `http://127.0.0.1:<port>` (inheriting identical `webPreferences` and navigation guards on child `/api/captures/` preview windows).
  - Preload exposes only a frozen read-only `window.scrennerDesktop` object (`{ isDesktop: true, platform }`) with zero `ipcRenderer` or Node globals.
- **In-Memory Bootstrap & Storage Isolation**:
  - Electron calls `startServer({ port: 0, dataDir, isProduction: true, writeBootstrapFile: false, quietSecrets: true })` and passes `bootstrapUrl` strictly in memory via `BrowserWindow.loadURL()`, never writing `bootstrap.url` or printing secrets to disk/stdout.
  - Packaged Windows builds store runtime data exclusively under `%LOCALAPPDATA%\SCRENNER` (local source-mode runs use the working directory's `.screnner` data directory unless `SCRENNER_DATA_DIR` is set).

---

## Verifying Unsigned Windows Releases (SmartScreen, SHA-256 & SHA-512)

Official Windows release binaries (`SCRENNER-Setup-1.0.0.exe` and `SCRENNER-Portable-1.0.0.exe`) are built directly in GitHub Actions from tagged commits without an Authenticode code-signing certificate (`forceCodeSigning: false`, `win.sign: false` in `packaging/electron-builder.yml`).

- Windows Defender SmartScreen may display **"Windows protected your PC"** on first launch.
- Before clicking **More info -> Run anyway**, verify the integrity of your downloaded `.exe` against `SHA256SUMS.txt` (lowercase hex SHA-256 for all release assets, including both `SCRENNER-Setup-1.0.0.exe` and `SCRENNER-Portable-1.0.0.exe`) and `latest.yml` (Base64-encoded SHA-512 for `SCRENNER-Setup-1.0.0.exe` only) published on the GitHub Release:

```powershell
Get-FileHash .\SCRENNER-Setup-1.0.0.exe -Algorithm SHA256
Get-FileHash .\SCRENNER-Portable-1.0.0.exe -Algorithm SHA256

# Optional: Base64 SHA-512 digest matching `sha512:` in latest.yml (Setup installer only; works in PowerShell 5.1 & 7)
$h = (Get-FileHash .\SCRENNER-Setup-1.0.0.exe -Algorithm SHA512).Hash
[Convert]::ToBase64String([byte[]](0..63 | ForEach-Object { [Convert]::ToByte($h.Substring($_ * 2, 2), 16) }))
```

Compare the SHA-256 hex outputs (case-insensitive) against `SHA256SUMS.txt`. For `SCRENNER-Setup-1.0.0.exe`, compare the Base64 SHA-512 digest above against `sha512:` in `latest.yml` (`Get-FileHash -Algorithm SHA512` alone prints hex, whereas `latest.yml` stores Base64). Never run a binary whose checksum does not match the release manifest.
