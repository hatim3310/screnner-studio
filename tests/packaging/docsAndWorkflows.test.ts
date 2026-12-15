import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CATEGORY_LABELS,
  DEVICE_PACKS,
  DEVICE_PRESETS,
  findPresetById,
} from '../../shared/devices.js';
import { CaptureModeSchema, ImageFormatSchema } from '../../shared/schemas.js';

const ROOT_DIR = path.resolve(import.meta.dirname, '../..');
const require = createRequire(import.meta.url);

interface JsYamlModule {
  load: (input: string) => unknown;
}

const jsYaml = require('js-yaml') as JsYamlModule;

interface PackageJsonShape {
  version: string;
  license?: string;
  repository?: { type?: string; url?: string };
  scripts?: Record<string, string>;
}

interface WorkflowStep {
  name?: string;
  if?: string;
  uses?: string;
  run?: string;
  shell?: string;
  env?: Record<string, string>;
  with?: Record<string, unknown>;
}

interface WorkflowJob {
  name?: string;
  'runs-on'?: string;
  strategy?: {
    matrix?: {
      os?: string[];
    };
  };
  steps?: WorkflowStep[];
}

interface WorkflowDocument {
  name?: string;
  on?: {
    push?: {
      branches?: string[];
      tags?: string[];
    };
    pull_request?: {
      branches?: string[];
    };
    workflow_dispatch?: unknown;
  };
  permissions?: Record<string, string>;
  jobs?: Record<string, WorkflowJob>;
}

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseWorkflow(relPath: string): WorkflowDocument {
  const raw = readProjectFile(relPath);
  const parsed = jsYaml.load(raw);
  expect(isRecord(parsed), `${relPath} must parse as a YAML object`).toBe(true);
  return parsed as WorkflowDocument;
}

function collectRunScripts(text: string): string[] {
  const matches = text.matchAll(/\bnpm\s+run\s+([a-zA-Z0-9:_-]+)/g);
  return Array.from(matches, (match) => match[1] ?? '').filter((name) => name.length > 0);
}

const EMOJI_REGEX = /\p{Extended_Pictographic}/u;
const PLACEHOLDER_REGEX = /\b(?:TODO|TBD)\b/;

describe('M3b Open-Source Documentation & GitHub CI/Release Workflows', () => {
  const pkg = JSON.parse(readProjectFile('package.json')) as PackageJsonShape;
  const rootDocs = ['README.md', 'ARCHITECTURE.md', 'CONTRIBUTING.md', 'SECURITY.md'] as const;

  it('provides a valid MIT LICENSE matching package.json', () => {
    const licenseText = readProjectFile('LICENSE');

    expect(pkg.license).toBe('MIT');
    expect(licenseText).toContain('MIT License');
    expect(licenseText).toContain('Copyright (c) 2026 SCRENNER Contributors');
    expect(licenseText).toContain('Permission is hereby granted, free of charge');
    expect(licenseText).not.toMatch(EMOJI_REGEX);
    expect(licenseText).not.toMatch(PLACEHOLDER_REGEX);
  });

  it('ensures all 4 root documentation files exist with zero legacy drift, placeholders, or emojis', () => {
    for (const docPath of rootDocs) {
      const content = readProjectFile(docPath);
      expect(content.trim().length, `${docPath} must not be empty`).toBeGreaterThan(200);
      expect(content, `${docPath} must not contain legacy Batch Screener branding`).not.toMatch(
        /Batch\s*Screener/i,
      );
      expect(content, `${docPath} must not reference .bat install scripts`).not.toContain('.bat');
      expect(content, `${docPath} must not contain desktop PWA branding`).not.toMatch(/desktop\s+PWA/i);
      expect(content, `${docPath} must not contain TODO/TBD placeholders`).not.toMatch(PLACEHOLDER_REGEX);
      expect(content, `${docPath} must not contain emojis`).not.toMatch(EMOJI_REGEX);
    }
  });

  it('documents Windows .exe installation, SmartScreen guidance, verified features, and dev quick-start in README.md', () => {
    const readme = readProjectFile('README.md');
    const setupExe = `SCRENNER-Setup-${pkg.version}.exe`;
    const portableExe = `SCRENNER-Portable-${pkg.version}.exe`;
    const repoBaseUrl = (pkg.repository?.url ?? '').replace(/\.git$/, '');

    expect(repoBaseUrl).toBe('https://github.com/hatim3310/screnner-studio');
    expect(readme).toContain(`${repoBaseUrl}/releases`);
    expect(readme).toContain(`${repoBaseUrl}/releases/latest`);
    expect(readme).toContain(setupExe);
    expect(readme).toContain(portableExe);
    expect(readme).toContain('%LOCALAPPDATA%\\SCRENNER');
    expect(readme).toContain('SmartScreen');
    expect(readme).toContain('Windows protected your PC');
    expect(readme).toContain('More info');
    expect(readme).toContain('Run anyway');
    expect(readme).toContain('SHA256SUMS.txt');
    expect(readme).toContain('latest.yml');
    expect(readme).toContain('SHA-512');
    expect(readme).toContain('Base64');
    expect(readme).toContain('ToBase64String');

    // End-user Windows install section must not advertise .screnner/session.token,
    // while Developer Quick-Start distinguishes local CLI mode (.screnner/session.token)
    // from packaged Windows .exe mode (%LOCALAPPDATA%\SCRENNER + in-memory bootstrap).
    const devSectionIndex = readme.indexOf('## Developer Quick-Start');
    expect(devSectionIndex).toBeGreaterThan(0);
    const endUserSection = readme.slice(0, devSectionIndex);
    const devSection = readme.slice(devSectionIndex);
    expect(endUserSection).not.toContain('.screnner/session.token');
    expect(devSection).toContain('.screnner/session.token');
    expect(devSection).toContain('bootstrap.url');

    // Verified feature summary bound to shared/devices.ts and shared/schemas.ts
    const iphoneFoldUnfolded = findPresetById('iphone-fold-unfolded');
    const iphoneFoldCover = findPresetById('iphone-fold-cover');
    expect(iphoneFoldUnfolded).toBeDefined();
    expect(iphoneFoldCover).toBeDefined();
    if (!iphoneFoldUnfolded || !iphoneFoldCover) {
      throw new Error('Expected iPhone Fold presets in shared/devices.ts');
    }

    expect(readme).toContain(String(DEVICE_PRESETS.length));
    expect(readme).toContain(String(Object.keys(CATEGORY_LABELS).length));
    expect(readme).toContain(String(DEVICE_PACKS.length));
    for (const pack of DEVICE_PACKS) {
      expect(readme).toContain(pack.id);
    }
    expect(readme).toContain('iPhone Fold');
    expect(readme).toContain(`${iphoneFoldUnfolded.width}x${iphoneFoldUnfolded.height}`);
    expect(readme).toContain(`${iphoneFoldCover.width}x${iphoneFoldCover.height}`);
    for (const format of ImageFormatSchema.options) {
      expect(readme).toContain(format);
    }
    for (const mode of CaptureModeSchema.options) {
      expect(readme).toContain(mode);
    }
    expect(readme).toContain('Region Picker');
    expect(readme).toContain('DOM Snap');
    expect(readme).toContain('Free Crop');
    expect(readme).toContain('Full Site Crawler');
    expect(readme).toContain('manifest.json');
    expect(readme).toContain('Security Center');

    // Developer quick-start & links
    expect(readme).toContain('24');
    expect(readme).toContain('>=22.5.0');
    expect(readme).toContain('npm ci');
    expect(readme).toContain('npx playwright install chromium');
    expect(readme).toContain('npm audit --audit-level=high');
    expect(readme).toContain('ARCHITECTURE.md');
    expect(readme).toContain('CONTRIBUTING.md');
    expect(readme).toContain('SECURITY.md');
    expect(readme).toContain('LICENSE');
  });

  it('documents system module boundaries, Electron/Playwright discovery, and Contributor Upgrade Guide in ARCHITECTURE.md', () => {
    const arch = readProjectFile('ARCHITECTURE.md');

    const requiredModules = [
      'shared/devices.ts',
      'shared/schemas.ts',
      'server/app.ts',
      'server/config.ts',
      'server/index.ts',
      'server/db/database.ts',
      'server/security/',
      'urlGuard.ts',
      'ssrfTransport.ts',
      'middleware.ts',
      'SAFE_FILENAME_REGEX',
      'auth.ts',
      'server/engine/',
      'captureEngine.ts',
      'captureJobs.ts',
      'compositor.ts',
      'regionAndCrawl.ts',
      'client/index.html',
      'client/src/',
      'App.tsx',
      'lib/api.ts',
      'electron/main.ts',
      'electron/preload.cts',
      'tsconfig.electron.json',
      'packaging/electron-builder.yml',
      'packaging/icons/',
      'scripts/',
      'prepare-browser-runtime.mjs',
      'package-win.mjs',
      'smoke-exe.mjs',
      'tests/e2e-suite/',
    ];
    for (const mod of requiredModules) {
      expect(arch, `ARCHITECTURE.md missing module reference: ${mod}`).toContain(mod);
    }

    const documentedRepoPaths = [
      'shared/devices.ts',
      'shared/schemas.ts',
      'server/app.ts',
      'server/config.ts',
      'server/index.ts',
      'server/db/database.ts',
      'server/security/',
      'server/security/urlGuard.ts',
      'server/security/ssrfTransport.ts',
      'server/security/middleware.ts',
      'server/security/auth.ts',
      'server/engine/',
      'server/engine/captureEngine.ts',
      'server/engine/captureJobs.ts',
      'server/engine/compositor.ts',
      'server/engine/regionAndCrawl.ts',
      'client/index.html',
      'client/src/',
      'client/src/App.tsx',
      'client/src/lib/api.ts',
      'electron/main.ts',
      'electron/preload.cts',
      'tsconfig.electron.json',
      'packaging/electron-builder.yml',
      'packaging/icons/',
      'scripts/',
      'scripts/prepare-browser-runtime.mjs',
      'scripts/package-win.mjs',
      'scripts/smoke-exe.mjs',
      'tests/e2e-suite/',
    ];
    for (const repoPath of documentedRepoPaths) {
      expect(
        fs.existsSync(path.join(ROOT_DIR, repoPath)),
        `Documented path in ARCHITECTURE.md does not exist on disk: ${repoPath}`,
      ).toBe(true);
    }

    const serverApp = readProjectFile('server/app.ts');
    expect(serverApp).toContain("app.get('/auth/bootstrap'");
    expect(serverApp).not.toContain('/api/auth/bootstrap');
    expect(arch).toContain('/auth/bootstrap');
    expect(arch).not.toContain('/api/auth/bootstrap');

    const documentedRoutes = [
      '/auth/bootstrap',
      '/api/auth/status',
      '/api/auth/unlock',
      '/api/auth/rotate',
      '/api/auth/logout',
      '/api/capture/jobs',
      '/api/capture/jobs/:id',
    ] as const;
    for (const route of documentedRoutes) {
      expect(serverApp, `server/app.ts missing route ${route}`).toContain(route);
      expect(arch, `ARCHITECTURE.md missing route ${route}`).toContain(route);
    }

    expect(arch).toContain(String(DEVICE_PRESETS.length));
    expect(arch).toContain(String(DEVICE_PACKS.length));
    for (const category of Object.keys(CATEGORY_LABELS)) {
      expect(arch).toContain(category);
    }
    for (const pack of DEVICE_PACKS) {
      expect(arch).toContain(pack.id);
    }

    expect(arch).toContain('PLAYWRIGHT_BROWSERS_PATH');
    expect(arch).toContain('discoverBrowserExecutable');
    expect(arch).toContain('chromium_headless_shell');
    expect(arch).toContain('EdgeCore');
    expect(arch).toContain('%LOCALAPPDATA%\\SCRENNER');
    expect(arch).toContain('writeBootstrapFile: false');
    expect(arch).toContain('Contributor Upgrade Guide');
    expect(arch).toContain('Adding a New Built-In Device Preset or Category');
    expect(arch).toContain('Adding a New Capture Mode or Output Format');
    expect(arch).toContain('Adding a New UI Workspace Panel / Tab');
  });

  it('documents contributor setup, verification commands, TypeScript/accessibility/security rules, and PR checklist in CONTRIBUTING.md', () => {
    const contributing = readProjectFile('CONTRIBUTING.md');

    expect(contributing).toContain('24');
    expect(contributing).toContain('>=22.5.0');
    expect(contributing).toContain('https://github.com/hatim3310/screnner-studio');
    expect(contributing).toContain('npm ci');
    expect(contributing).toContain('npx playwright install chromium');
    expect(contributing).toContain('npm run typecheck');
    expect(contributing).toContain('npm run lint');
    expect(contributing).toContain('npm test');
    expect(contributing).toContain('npm run build');
    expect(contributing).toContain('npm audit --audit-level=high');
    expect(contributing).toContain('npm run prepackage:win');
    expect(contributing).toContain('npm run package:win');
    expect(contributing).toContain('npm run smoke:exe');
    expect(contributing).toContain('no-explicit-any');
    expect(contributing).toContain('@ts-ignore');
    expect(contributing).toContain('WCAG AA');
    expect(contributing).toContain('requireAuthMiddleware');
    expect(contributing).toContain('Pull Request Checklist');
  });

  it('documents zero-trust controls, Electron hardening, supported versions, and vulnerability reporting in SECURITY.md', () => {
    const security = readProjectFile('SECURITY.md');

    expect(security).toContain('1.0.x');
    expect(security).toContain('https://github.com/hatim3310/screnner-studio/security/advisories/new');
    expect(security).toContain('127.0.0.1');
    expect(security).toContain('hostHeaderGuard');
    expect(security).toContain('originGuard');
    expect(security).toContain('Sec-Fetch-Site');
    expect(security).toContain('httpOnly: true');
    expect(security).toContain("sameSite: 'strict'");
    expect(security).toContain('timingSafeEqual');
    expect(security).toContain('createRateLimiters');
    expect(security).toContain('urlGuard.ts');
    expect(security).toContain('ssrfTransport.ts');
    expect(security).toContain('contextIsolation: true');
    expect(security).toContain('sandbox: true');
    expect(security).toContain('nodeIntegration: false');
    expect(security).toContain('webSecurity: true');
    expect(security).toContain('window.scrennerDesktop');
    expect(security).toContain('%LOCALAPPDATA%\\SCRENNER');
    expect(security).toContain('SmartScreen');
    expect(security).toContain('SHA256SUMS.txt');
    expect(security).toContain('latest.yml');
    expect(security).toContain('SHA-512');
    expect(security).toContain('Base64');
    expect(security).toContain('ToBase64String');
  });

  it('defines a valid cross-platform CI workflow in .github/workflows/ci.yml', () => {
    const raw = readProjectFile('.github/workflows/ci.yml');
    expect(raw).not.toMatch(EMOJI_REGEX);
    expect(raw).not.toMatch(PLACEHOLDER_REGEX);

    const workflow = parseWorkflow('.github/workflows/ci.yml');
    expect(workflow.on?.push?.branches).toContain('main');
    expect(workflow.on?.pull_request?.branches).toContain('main');
    expect(workflow.permissions).toEqual({ contents: 'read' });

    const jobs = workflow.jobs ?? {};
    const jobEntries = Object.values(jobs);
    expect(jobEntries.length).toBeGreaterThan(0);

    const verifyJob = jobEntries[0];
    expect(verifyJob?.strategy?.matrix?.os).toEqual(['ubuntu-latest', 'windows-latest']);

    const steps = verifyJob?.steps ?? [];
    const checkoutStep = steps.find((step) => step.uses?.startsWith('actions/checkout@v4'));
    expect(checkoutStep).toBeDefined();

    const setupNodeStep = steps.find((step) => step.uses?.startsWith('actions/setup-node@v4'));
    expect(setupNodeStep?.with?.['node-version']).toBe('24');
    expect(setupNodeStep?.with?.cache).toBe('npm');

    const runCommands = steps.map((step) => step.run ?? '').filter((cmd) => cmd.length > 0);
    const joinedRuns = runCommands.join('\n');
    expect(joinedRuns).toContain('npm ci');
    expect(joinedRuns).toContain('npm audit --audit-level=high');
    expect(joinedRuns).toContain('npm run typecheck');
    expect(joinedRuns).toContain('npm run lint');
    expect(joinedRuns).toContain('npm run build');
    expect(joinedRuns).toContain('npx playwright install --with-deps chromium');
    expect(joinedRuns).toContain('npx playwright install chromium');
    expect(joinedRuns).toContain('npm test');

    const linuxInstallStep = steps.find((step) =>
      (step.run ?? '').includes('npx playwright install --with-deps chromium'),
    );
    expect(linuxInstallStep?.if).toContain("runner.os == 'Linux'");

    const windowsInstallStep = steps.find(
      (step) => (step.run ?? '').trim() === 'npx playwright install chromium',
    );
    expect(windowsInstallStep?.if).toContain("runner.os == 'Windows'");

    const playwrightInstallIndex = steps.findIndex((step) =>
      (step.run ?? '').includes('npx playwright install'),
    );
    const testIndex = steps.findIndex((step) => (step.run ?? '').includes('npm test'));
    expect(playwrightInstallIndex).toBeGreaterThanOrEqual(0);
    expect(testIndex).toBeGreaterThan(playwrightInstallIndex);
  });

  it('defines a valid Windows release workflow in .github/workflows/release.yml', () => {
    const raw = readProjectFile('.github/workflows/release.yml');
    expect(raw).not.toMatch(EMOJI_REGEX);
    expect(raw).not.toMatch(PLACEHOLDER_REGEX);
    expect(raw).not.toContain('SCRENNER-Portable-*.exe.blockmap');

    const workflow = parseWorkflow('.github/workflows/release.yml');
    expect(workflow.on?.push?.tags).toContain('v*');
    expect(workflow.on?.workflow_dispatch).toBeDefined();
    expect(workflow.permissions).toEqual({ contents: 'write' });

    const jobs = workflow.jobs ?? {};
    const jobEntries = Object.values(jobs);
    expect(jobEntries.length).toBe(1);

    const releaseJob = jobEntries[0];
    expect(releaseJob?.['runs-on']).toBe('windows-latest');

    const steps = releaseJob?.steps ?? [];
    const checkoutStep = steps.find((step) => step.uses?.startsWith('actions/checkout@v4'));
    expect(checkoutStep).toBeDefined();

    const setupNodeStep = steps.find((step) => step.uses?.startsWith('actions/setup-node@v4'));
    expect(setupNodeStep?.with?.['node-version']).toBe('24');
    expect(setupNodeStep?.with?.cache).toBe('npm');

    const tagCheckStep = steps.find((step) => (step.run ?? '').includes('package.json'));
    expect(tagCheckStep?.if).toContain('refs/tags/v');

    const joinedRuns = steps.map((step) => step.run ?? '').join('\n');
    expect(joinedRuns).toContain('npm ci');
    expect(joinedRuns).toContain('npx playwright install chromium');
    expect(joinedRuns).toContain('npm audit --audit-level=high');
    expect(joinedRuns).toContain('npm run typecheck');
    expect(joinedRuns).toContain('npm run lint');
    expect(joinedRuns).toContain('npm run prepackage:win');
    expect(joinedRuns).toContain('npm test');
    expect(joinedRuns).toContain('npm run package:win');
    expect(joinedRuns).toContain('npm run smoke:exe');
    expect(joinedRuns).toContain('SHA256SUMS.txt');

    const packageStep = steps.find((step) => (step.run ?? '').includes('npm run package:win'));
    expect(packageStep?.env?.CSC_IDENTITY_AUTO_DISCOVERY).toBe('false');

    const checksumStep = steps.find((step) => (step.run ?? '').includes('SHA256SUMS.txt'));
    expect(checksumStep?.run).toContain('SCRENNER-Setup-*.exe');
    expect(checksumStep?.run).toContain('SCRENNER-Portable-*.exe');
    expect(checksumStep?.run).toContain("Where-Object { $_.Extension -eq '.exe' }");
    expect(checksumStep?.run).toContain('SCRENNER-Setup-*.exe.blockmap');
    expect(checksumStep?.run).toContain('latest.yml');

    const expectedGlobs = [
      'release/SCRENNER-Setup-*.exe',
      'release/SCRENNER-Portable-*.exe',
      'release/SCRENNER-Setup-*.exe.blockmap',
      'release/latest.yml',
      'release/SHA256SUMS.txt',
    ];

    const uploadArtifactStep = steps.find((step) => step.uses?.startsWith('actions/upload-artifact@v4'));
    expect(uploadArtifactStep).toBeDefined();
    const uploadLines = String(uploadArtifactStep?.with?.path ?? '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    expect(uploadLines).toEqual(expectedGlobs);

    const ghReleaseStep = steps.find((step) => step.uses?.startsWith('softprops/action-gh-release@v2'));
    expect(ghReleaseStep).toBeDefined();
    expect(ghReleaseStep?.if).toContain("startsWith(github.ref, 'refs/tags/v')");
    const releaseLines = String(ghReleaseStep?.with?.files ?? '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    expect(releaseLines).toEqual(expectedGlobs);
  });

  it('ensures every npm run script referenced across docs and workflows exists in package.json', () => {
    const availableScripts = new Set(Object.keys(pkg.scripts ?? {}));
    const filesExpectingScripts = new Set<string>([
      'README.md',
      'CONTRIBUTING.md',
      '.github/workflows/ci.yml',
      '.github/workflows/release.yml',
    ]);
    const filesToScan = [...rootDocs, '.github/workflows/ci.yml', '.github/workflows/release.yml'];

    for (const relPath of filesToScan) {
      const content = readProjectFile(relPath);
      const referencedScripts = collectRunScripts(content);
      if (filesExpectingScripts.has(relPath)) {
        expect(referencedScripts.length, `Expected npm run commands in ${relPath}`).toBeGreaterThan(0);
      }
      for (const scriptName of referencedScripts) {
        expect(
          availableScripts.has(scriptName),
          `Referenced script "npm run ${scriptName}" in ${relPath} does not exist in package.json`,
        ).toBe(true);
      }
    }
  });
});
