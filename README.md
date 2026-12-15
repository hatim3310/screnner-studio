<div align="center">

<img src="docs/github-banner.svg" alt="SCRENNER â€” High-Resolution Responsive Capture Studio" width="100%" />

<br />
<br />

[![Release](https://img.shields.io/github/v/release/hatim3310/screnner-studio?style=flat-square&color=FF4D00&label=Release)](https://github.com/hatim3310/screnner-studio/releases/latest)
[![CI](https://img.shields.io/github/actions/workflow/status/hatim3310/screnner-studio/ci.yml?style=flat-square&label=CI)](https://github.com/hatim3310/screnner-studio/actions/workflows/ci.yml)
[![Platform](https://img.shields.io/badge/Platform-Windows%2010%20%2F%2011%20(.exe)-141619?style=flat-square&labelColor=272B33)](https://github.com/hatim3310/screnner-studio/releases/latest)
[![Node](https://img.shields.io/badge/Node.js-%3E%3D22.5.0%20(24%20LTS)-141619?style=flat-square&labelColor=272B33)](https://nodejs.org/)
[![License](https://img.shields.io/badge/License-MIT-16A34A?style=flat-square&labelColor=272B33)](LICENSE)

<p align="center">
  <strong>Open-source, zero-trust, local-first responsive web screenshot &amp; viewport capture studio.</strong><br />
  Capture public websites or local dev servers across 27+ responsive &amp; foldable screens â€” including <strong>iPhone Fold</strong> â€” at up to <strong>4x Master DPI</strong>, with interactive DOM region selection, multi-page site crawling, and one-click ZIP bundles.
</p>

<p align="center">
  <a href="#download-and-install-on-windows-no-nodejs-required"><strong>Download Windows .exe</strong></a>
  &nbsp;&middot;&nbsp;
  <a href="https://hatim3310.github.io/screnner-studio/">Website</a>
  &nbsp;&middot;&nbsp;
  <a href="#core-features">Features</a>
  &nbsp;&middot;&nbsp;
  <a href="#responsive--foldable-device-matrix">Device Matrix</a>
  &nbsp;&middot;&nbsp;
  <a href="#zero-trust-architecture">Architecture &amp; Security</a>
  &nbsp;&middot;&nbsp;
  <a href="#developer-quick-start">Developer Quick-Start</a>
  &nbsp;&middot;&nbsp;
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

</div>

---

## Why SCRENNER?

Most screenshot tools upload your URLs to remote cloud servers, struggle with local development servers, or lack modern foldable viewports. **SCRENNER** runs **100% locally on your machine** with an intuitive, beginner-friendly studio interface backed by a hardened zero-trust engine.

| Pillar | What You Get |
| :--- | :--- |
| **Zero Cloud, 100% Local-First** | Built with Electron, React 19, Express, Playwright, and built-in `node:sqlite`. Your URLs, screenshots, custom presets, and logs never leave your PC. |
| **Every Screen, Including Foldables** | **27 built-in presets across 6 categories** â€” from 320px stress tests and **iPhone Fold (Unfolded &amp; Cover)** to 4K UHD monitors and Social/TV formats â€” plus unlimited custom SQLite screens. |
| **Whole Site or Exact Region** | Capture above-the-fold viewports, full scrolling pages, individual DOM elements (`DOM Snap`), freehand pixel crops (`Free Crop`), or entire multi-page same-origin sites in one batch. |
| **Zero-Trust Security by Default** | Loopback-only (`127.0.0.1`) server isolation, DNS-pinned SSRF firewall, explicit opt-in **Localhost Mode**, hardened Electron preload/sandbox, and SHA-256 integrity hashing on every asset. |

---

## Download and Install on Windows (No Node.js Required)

End users do **not** need Node.js, Git, or developer tools. Download the latest signed-checksum Windows release directly from GitHub:

- **Latest Release:** [https://github.com/hatim3310/screnner-studio/releases/latest](https://github.com/hatim3310/screnner-studio/releases/latest)
- **All Releases:** [https://github.com/hatim3310/screnner-studio/releases](https://github.com/hatim3310/screnner-studio/releases)

| Package | Best For | Details |
| :--- | :--- | :--- |
| **`SCRENNER-Setup-1.0.0.exe`** *(Recommended)* | Everyday desktop use | Per-user NSIS Windows installer (no administrator privileges required). Creates **SCRENNER Studio** Desktop and Start Menu shortcuts, registers clean Windows uninstallation, and bundles the local Chromium headless runtime with automatic Microsoft Edge / Google Chrome fallback. |
| **`SCRENNER-Portable-1.0.0.exe`** | USB drives or instant trials | Portable single-file Windows executable that launches directly with zero installation. |

### First Launch & Local-First Storage

- **Automatic In-Memory Unlock:** The Windows `.exe` starts an isolated loopback server (`127.0.0.1` on an ephemeral port) and unlocks your desktop window automatically using an in-memory bootstrap handoff â€” no manual token entry required.
- **Local Data Directory:** Captures, SQLite history (`screnner.db`), custom device presets, and security audit logs stay private on your PC in `%LOCALAPPDATA%\SCRENNER`.
- **Automatic Browser Resolution:** Uses the bundled headless Chromium runtime first and automatically resolves installed Windows browsers (Microsoft Edge, EdgeCore, or Google Chrome) if needed.

<details>
<summary><strong>Windows SmartScreen Notice &amp; Checksum Verification (Unsigned Open-Source Releases)</strong></summary>

<br />

Because SCRENNER is distributed as an unsigned open-source Windows binary without a commercial Authenticode code-signing certificate, Windows Defender SmartScreen may display **"Windows protected your PC"** on first run:

1. Verify the downloaded `.exe` integrity before running it using `SHA256SUMS.txt` (lowercase hex SHA-256 for all release assets, including both `SCRENNER-Setup-1.0.0.exe` and `SCRENNER-Portable-1.0.0.exe`) and `latest.yml` (Base64-encoded SHA-512 for `SCRENNER-Setup-1.0.0.exe` only) attached to the same GitHub Release:
   ```powershell
   Get-FileHash .\SCRENNER-Setup-1.0.0.exe -Algorithm SHA256
   Get-FileHash .\SCRENNER-Portable-1.0.0.exe -Algorithm SHA256

   # Optional: Base64 SHA-512 digest matching `sha512:` in latest.yml (Setup installer only; works in PowerShell 5.1 & 7)
   $h = (Get-FileHash .\SCRENNER-Setup-1.0.0.exe -Algorithm SHA512).Hash
   [Convert]::ToBase64String([byte[]](0..63 | ForEach-Object { [Convert]::ToByte($h.Substring($_ * 2, 2), 16) }))
   ```
   Compare the SHA-256 hex output (case-insensitive) against `SHA256SUMS.txt`. For `SCRENNER-Setup-1.0.0.exe`, compare the Base64 SHA-512 output above against `sha512:` in `latest.yml` (`Get-FileHash -Algorithm SHA512` alone prints hex, whereas `latest.yml` stores Base64).
2. In the SmartScreen prompt, click **More info**, confirm the file name matches your downloaded release, and click **Run anyway**.
3. If you prefer to audit and compile the `.exe` locally from source, follow the [Developer Quick-Start](#developer-quick-start) below.

</details>

---

## Core Features

### 1. Effortless 3-Step Studio Workflow

1. **Paste Any Link:** Enter a public website (`https://...`) or enable the explicit **Localhost Mode** switch to capture local development servers (`http://localhost:3000`, `127.0.0.1:5173`, etc.).
2. **Pick Screens &amp; Capture Scope:** Select one device, multiple breakpoints, or a curated 1-click pack from the Responsive Media Bar, and choose `viewport`, `fullpage`, `selector`, or `clip`.
3. **Capture &amp; Export:** Inspect live high-DPI outputs with zoom &amp; side-by-side compare, then download lossless files or a single ZIP archive with full metadata.

### 2. High-Resolution Capture Engine &amp; Precision Controls

- **Output Formats:** Lossless `png`, high-efficiency `webp`, `jpeg`, and vector `pdf`.
- **Capture Modes:**
  - `viewport` â€” Pixel-exact above-the-fold capture.
  - `fullpage` â€” Smooth auto-scroll capture that triggers lazy-loaded assets.
  - `selector` â€” Isolate any CSS selector with configurable outer padding.
  - `clip` â€” Capture an exact `(x, y, width, height)` pixel rectangle.
- **Studio Rendering Controls:** `1x-4x` DPI scaling, global or per-device Portrait/Landscape orientation, Light / Dark / No-Preference color scheme emulation, reduced-motion toggle, tracker blocking, and optional **Architectural Studio Framing** with **Foldable Hinge Crease Guides**.

### 3. Interactive Region Picker (`DOM Snap` &amp; `Free Crop`)

Capture any specific part of a page visually without writing CSS by hand:
- **`DOM Snap`:** Renders a live inspection map of semantic DOM landmarks (`header`, `nav`, `section`, `#hero`, `footer`, cards) so you can hover and click to lock onto any element.
- **`Free Crop`:** Click and drag a precision pixel marquee rectangle anywhere on the page and capture only that area at up to `4x` DPI.

### 4. Full Site Crawler (Same-Origin SPA-Aware)

Screen an entire website automatically without leaving its origin:
- Discovers internal same-origin routes (`1-15` pages, depth `1-2`) with SPA hydration settling.
- Runs cancellable, asynchronous multi-device capture jobs with live step-by-step progress across every selected viewport.

### 5. Gallery, Responsive Compare &amp; ZIP Export

- Searchable, paginated SQLite capture history displaying output dimensions, duration, file size, and **SHA-256** integrity digests.
- Side-by-side **Responsive Compare** mode and full-screen lightbox viewer.
- One-click bulk **ZIP export** containing every selected capture plus a structured `manifest.json`.

### 6. Built-In Security Center

- Real-time zero-trust security posture dashboard and SQLite security audit log.
- One-click **Session Token Rotation** and full local history/file purge.

---

## Responsive &amp; Foldable Device Matrix

SCRENNER ships with **27 built-in device presets across 6 categories**, **4 one-click preset packs**, and **unlimited custom presets** (`200-4096px`, `1x-4x` DPR) persisted in SQLite.

| Category | Count | Included Presets |
| :--- | :---: | :--- |
| **Foldables** | 6 | **iPhone Fold Unfolded** (`780x844`), **iPhone Fold Cover** (`390x844`), Galaxy Z Fold 6 (Unfolded &amp; Cover), Galaxy Z Flip 6 (horizontal hinge), Pixel 9 Pro Fold â€” with optional hinge crease guide |
| **Smartphones** | 5 | Mobile Small (`320px`), iPhone SE, iPhone 16, iPhone 16 Pro Max, Galaxy S25 Ultra |
| **Tablets** | 4 | iPad Mini, iPad Air 11", iPad Pro 13", Surface Pro 11 |
| **Laptops** | 4 | MacBook Air 13", Laptop HD 1366, MacBook Pro 14", MacBook Pro 16" |
| **Desktops &amp; 4K** | 4 | Desktop FHD 1080p, Desktop QHD 1440p, Ultra-Wide 21:9, Desktop 4K UHD |
| **TV &amp; Social** | 4 | Smart TV 4K, Open Graph Card (`1200x630`), Social Story (`9:16`), Social Post (`4:5`) |

**Curated 1-Click Device Packs (4):**
- `core-responsive` â€” Essential mobile, foldable, tablet, and desktop breakpoints.
- `foldable-suite` â€” Complete foldable cover + unfolded test suite (iPhone Fold, Galaxy Z Fold 6, Pixel 9 Pro Fold).
- `all-breakpoints` â€” Full responsive sweep from `320px` compact mobile up to `4K UHD`.
- `social-showcase` â€” Desktop hero + Open Graph, Story `9:16`, and Portrait Post `4:5`.

---

## Zero-Trust Architecture

Every capture flows through strict local boundaries so untrusted web pages can never pivot into your LAN, cloud metadata endpoints, or local filesystem.

```mermaid
flowchart LR
  UI["Electron Desktop Shell\n(contextIsolation + sandbox)"] -->|"127.0.0.1 + HttpOnly Cookie + CSRF"| API["Express API\n(Host / Origin / Rate-Limit Guards)"]
  API -->|"DNS-Pinned Validation"| GUARD["SSRF Firewall\n(urlGuard.ts + ssrfTransport.ts)"]
  GUARD -->|"Allowed Public / Opt-In Localhost"| ENGINE["Ephemeral Playwright Chromium\n(Zero Shared State + Sub-Request Filter)"]
  ENGINE -->|"UUID-Only Safe Paths + SHA-256"| DB["Local SQLite + File Store\n(%LOCALAPPDATA%\\SCRENNER)"]
```

| Security Layer | Protection Enforced |
| :--- | :--- |
| **Loopback &amp; Origin Isolation** | Binds strictly to `127.0.0.1`; validates `Host`, `Origin`, and `Sec-Fetch-Site` headers to defeat DNS rebinding and cross-site probing. |
| **Session &amp; CSRF Defense** | `HttpOnly; SameSite=Strict` cookies + constant-time (`timingSafeEqual`) `X-CSRF-Token` verification on every state mutation. |
| **DNS-Pinned SSRF Firewall** | Blocks `file://`, `javascript:`, `ftp://`, `data:`, credentials-in-URL, RFC1918 private LANs, cloud metadata (`169.254.169.254`, `fd00:ec2::254`, `metadata.google.internal`), IPv4-mapped IPv6 bypasses, and redirects â€” across both initial requests and Playwright sub-requests. |
| **Electron Desktop Hardening** | `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, `webSecurity: true`, and strict permission/navigation denial. |
| **Storage Integrity** | Strict UUIDv4 file naming (`SAFE_FILENAME_REGEX`) preventing path traversal, plus SHA-256 hashing and zero-dependency ZIP assembly (`fflate`). |

For the full threat model and vulnerability disclosure policy, see [SECURITY.md](SECURITY.md).

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Desktop Shell &amp; Packaging** | Electron, `electron-builder` (Windows NSIS Setup + Portable `.exe`) |
| **Frontend Studio** | React 19, TypeScript (strict), Tailwind CSS v4, GSAP (`@gsap/react`), Lucide Icons |
| **Backend &amp; Capture Engine** | Node.js 24 LTS, Express, Playwright (Chromium), Zod, `fflate` |
| **Database** | Built-in `node:sqlite` (WAL mode, strict relational constraints, zero native C++ build tools) |
| **Testing &amp; Quality** | Vitest, Supertest, Playwright E2E Suite, ESLint 9, GitHub Actions CI/Release |

---

## Developer Quick-Start

### Prerequisites

- **Node.js `>=22.5.0`** (**Node.js 24 LTS** recommended; required for built-in `node:sqlite`)
- **npm** (bundled with Node.js)

### Clone, Install &amp; Run Locally

```bash
git clone https://github.com/hatim3310/screnner-studio.git
cd screnner-studio
npm ci
npx playwright install chromium
npm run dev
```

On Ubuntu/Debian Linux, install Playwright Chromium together with OS libraries:

```bash
npx playwright install --with-deps chromium
```

### Packaged Windows `.exe` vs. Local CLI / Web Mode

- **Packaged Windows `.exe` (`SCRENNER-Setup-1.0.0.exe` / `SCRENNER-Portable-1.0.0.exe`):** Stores data in `%LOCALAPPDATA%\SCRENNER` and authenticates the Electron window via an in-memory bootstrap URL without writing `bootstrap.url` to disk or requiring manual token entry.
- **Local CLI / Web Mode (`npm run dev` or `npm start`):** Runs the Express server locally on `127.0.0.1:4177` (with automatic ephemeral port fallback), stores data in `.screnner/` (override with `SCRENNER_DATA_DIR`), and writes `.screnner/session.token` (`0600`) for manual browser unlock when opening the web UI directly.

### Build the Windows `.exe` Locally

```bash
npm run prepackage:win
npm run package:win
npm run smoke:exe
```

Built binaries are output to `release/`:
- `release/SCRENNER-Setup-1.0.0.exe`
- `release/SCRENNER-Portable-1.0.0.exe`
- `release/latest.yml`

### Verified Package Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Start Express backend and Vite frontend concurrently |
| `npm run dev:server` | Start Express/TypeScript backend watcher only |
| `npm run dev:client` | Start Vite frontend dev server only |
| `npm run typecheck` | Strict TypeScript checks across client, server, and Electron |
| `npm run lint` | ESLint checks across `server`, `client`, `shared`, `electron`, `scripts`, and `tests` |
| `npm test` | Run Vitest unit, security, UI, and packaging test suites |
| `npm run test:watch` | Run Vitest in interactive watch mode |
| `npm run build` | Build production client, server, and Electron bundles |
| `npm run build:client` | Build React frontend into `dist-client/` |
| `npm run build:server` | Compile Express backend into `dist-server/` |
| `npm run build:electron` | Compile Electron main + preload into `dist-electron/` |
| `npm run electron:compile` | Alias for `build:electron` |
| `npm start` | Run compiled production Express server in local CLI/web mode |
| `npm run prepackage:win` | Build all targets and stage Windows Chromium headless shell |
| `npm run package:win` | Build `release/SCRENNER-Setup-1.0.0.exe` and `SCRENNER-Portable-1.0.0.exe` |
| `npm run smoke:exe` | Verify PE headers and live `SCRENNER_SMOKE_TEST=1` `.exe` launch |
| `npm audit --audit-level=high` | Verify zero high/critical dependency vulnerabilities |

---

## Project Documentation &amp; Open-Source Community

SCRENNER is built to be transparent, hackable, and easy to extend by contributors:

| Document | Purpose |
| :--- | :--- |
| [ARCHITECTURE.md](ARCHITECTURE.md) | System boundaries, zero-trust security architecture, browser discovery, and contributor upgrade guide |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Prerequisites, development workflow, coding &amp; accessibility standards, and pull request checklist |
| [SECURITY.md](SECURITY.md) | Threat model, SSRF/Electron hardening controls, release checksum verification, and vulnerability reporting |
| [LICENSE](LICENSE) | MIT License â€” free to use, audit, modify, and distribute |

---

<div align="center">
  <sub>Built with precision for designers, QA engineers, and developers. Licensed under the <a href="LICENSE">MIT License</a>.</sub>
</div>
