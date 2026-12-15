# Contributing to SCRENNER

Thank you for contributing to **SCRENNER**. This guide covers local setup, engineering and security standards, accessibility expectations, and the verification checklist required before opening a pull request.

- **Repository:** [https://github.com/hatim3310/screnner-studio](https://github.com/hatim3310/screnner-studio)
- **Issues:** [https://github.com/hatim3310/screnner-studio/issues](https://github.com/hatim3310/screnner-studio/issues)
- **Releases:** [https://github.com/hatim3310/screnner-studio/releases](https://github.com/hatim3310/screnner-studio/releases)
- **Security Advisories:** [https://github.com/hatim3310/screnner-studio/security/advisories](https://github.com/hatim3310/screnner-studio/security/advisories)

---

## Development Setup

### Prerequisites
- **Node.js `24` LTS** recommended (minimum `>=22.5.0` required for built-in `node:sqlite`)
- **npm** (bundled with Node.js)
- Windows 10/11 (required only for Windows `.exe` packaging and smoke tests; core server/UI development and Vitest suites run on both Windows and Linux)

### Bootstrap Locally

```bash
git clone https://github.com/hatim3310/screnner-studio.git
cd screnner-studio
npm ci
npx playwright install chromium
```

On Ubuntu/Debian Linux, install Playwright system dependencies as well:

```bash
npx playwright install --with-deps chromium
```

### Development & Build Commands

```bash
npm run dev             # Start Express backend (tsx watch) + Vite frontend concurrently
npm run build           # Build client (dist-client/), server (dist-server/), and Electron (dist-electron/)
npm start               # Run the compiled production server locally on 127.0.0.1
```

When running locally from source (`npm run dev` or `npm start`), SCRENNER stores its SQLite database, capture files, and local unlock token inside the working directory's `.screnner` folder (override with `SCRENNER_DATA_DIR`). Packaged Windows `.exe` builds store data in `%LOCALAPPDATA%\SCRENNER` and unlock automatically via an in-memory bootstrap handoff.

---

## Required Verification Commands

Every pull request must pass all checks below with zero errors or warnings:

```bash
npm run typecheck                  # Strict TypeScript checks across client, server, and electron
npm run lint                       # ESLint checks across server, client, shared, electron, scripts, tests
npm test                           # Full Vitest suite (security, DB, engine, UI, packaging)
npm run build                      # Production build of client, server, and Electron targets
npm audit --audit-level=high       # Zero unmitigated high/critical dependency vulnerabilities
```

For changes affecting `electron/`, `packaging/`, `scripts/`, or Windows distribution:

```bash
npm run prepackage:win             # Build all targets + stage chromium-headless-shell runtime
npm run package:win                # Build NSIS Setup & Portable .exe into release/
npm run smoke:exe                  # Validate PE headers and live SCRENNER_SMOKE_TEST=1 execution
```

---

## Engineering & TypeScript Standards

1. **Strict TypeScript Only**:
   - `@typescript-eslint/no-explicit-any` is configured as an **error**. Never use `any`, `@ts-ignore`, `@ts-expect-error`, or `eslint-disable` to bypass type errors.
   - Keep `shared/schemas.ts` as the single source of truth for request/response validation and shared TypeScript types.
2. **Minimal, Root-Cause Fixes**:
   - Perform root-cause analysis rather than adding workarounds, arbitrary `setTimeout` delays, or silent `catch` blocks.
3. **Database Integrity**:
   - Keep SQL queries parameterized (`node:sqlite` prepared statements), enforce constraints in `server/db/database.ts`, and clean up capture files safely when purging records.

---

## Security Standards

SCRENNER operates under a zero-trust local architecture. Never weaken any of the following boundaries:

- **Input Validation**: Validate every API body and query parameter with strict Zod schemas (`shared/schemas.ts`, `server/app.ts`), including prototype-pollution key checks.
- **Auth & CSRF**: Protect all authenticated routes with `requireAuthMiddleware` and constant-time CSRF token validation (`X-CSRF-Token`). Keep `HttpOnly` and `SameSite=Strict` cookie flags intact.
- **Loopback & DNS-Rebinding**: Preserve `127.0.0.1` binding, `hostHeaderGuard`, and `originGuard` (keep `devClientPort` gated strictly to `!config.isProduction`).
- **SSRF Firewall**: All outbound capture, inspect, and crawl requests must pass through `validateTargetUrl` (`server/security/urlGuard.ts`) and `executePinnedHttpRequest` (`server/security/ssrfTransport.ts`), including `30x` redirect re-validation and WebSocket/ServiceWorker blocking.
- **Electron Isolation**: Preserve `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`, `writeBootstrapFile: false`, `quietSecrets: true`, and the minimal read-only `window.scrennerDesktop` preload bridge. Never expose `ipcRenderer` or Node globals to the renderer.

---

## UI, Design & Accessibility Standards

- **Visual Discipline**: Use solid, opaque architectural surfaces with crisp 1px borders and the existing design tokens in `client/src/index.css`. Do **not** add emojis, glassmorphism (`backdrop-blur`), AI pill badges, or multi-color decorative gradients.
- **WCAG AA & Keyboard Accessibility**:
  - Maintain >= 4.5:1 text contrast in both light and dark modes.
  - Use semantic HTML (`<button>`, `<a>`, `<label htmlFor>`, `role="tab"`, `role="dialog"` / `role="alertdialog"`). Never nest interactive elements inside buttons/links.
  - Support keyboard operation (`Tab`, `Enter`/`Space`, and `Escape` to dismiss dialogs/lightboxes) and verify zero horizontal overflow across mobile (`375px`) and desktop viewports.
- **Complete Component States**: Handle `default`, `loading`, `progress`, `empty`, `success`, and `error` states explicitly with plain-language guidance.
- **GSAP Motion**: Animate `transform` and `opacity` with proper cleanup (`useGSAP` / `gsap.context()`) and respect `prefers-reduced-motion`.

---

## Pull Request Checklist

- [ ] Code adheres to strict TypeScript (zero `any`, zero `@ts-ignore`) and zero-trust security rules.
- [ ] UI changes preserve WCAG AA contrast, keyboard navigation, and zero emojis/glassmorphism/gradients/AI pill badges.
- [ ] Behavioral tests added or updated in `tests/` for new logic, UI flows, or security boundaries.
- [ ] `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, and `npm audit --audit-level=high` all pass locally.
- [ ] Documentation (`README.md`, `ARCHITECTURE.md`, `SECURITY.md`) updated if architecture, scripts, or user-facing behavior changed.
