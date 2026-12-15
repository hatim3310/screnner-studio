import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT_DIR = path.resolve(import.meta.dirname, '../..');

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

describe('M3a Electron Security & OSS Packaging Metadata', () => {
  it('enforces hardened Electron BrowserWindow, preload, and loopback isolation in electron/main.ts and electron/preload.cts', () => {
    const mainSource = readProjectFile('electron/main.ts');
    const preloadSource = readProjectFile('electron/preload.cts');

    // Hardened webPreferences
    expect(mainSource).toContain('contextIsolation: true');
    expect(mainSource).toContain('nodeIntegration: false');
    expect(mainSource).toContain('sandbox: true');
    expect(mainSource).toContain('webSecurity: true');
    expect(mainSource).toContain('allowRunningInsecureContent: false');
    expect(mainSource).toContain('experimentalFeatures: false');
    expect(mainSource).toContain('devTools: !app.isPackaged && !isSmokeTest');

    // Single-instance, menu removal, and permission denial
    expect(mainSource).toContain('app.requestSingleInstanceLock()');
    expect(mainSource).toContain('Menu.setApplicationMenu(null)');
    expect(mainSource).toContain('setPermissionRequestHandler');
    expect(mainSource).toContain('callback(false)');
    expect(mainSource).toContain('setPermissionCheckHandler(() => false)');

    // Loopback navigation / redirect / popup / webview guards
    expect(mainSource).toContain("parsed.protocol === 'http:'");
    expect(mainSource).toContain("parsed.hostname === '127.0.0.1'");
    expect(mainSource).toContain("on('will-navigate'");
    expect(mainSource).toContain("on('will-redirect'");
    expect(mainSource).toContain("on('will-attach-webview'");
    expect(mainSource).toContain('setWindowOpenHandler');
    expect(mainSource).toContain("startsWith('/api/captures/')");
    expect(mainSource).toContain("return { action: 'deny' }");

    // In-memory bootstrap & secret suppression
    expect(mainSource).toContain('port: 0');
    expect(mainSource).toContain('isProduction: true');
    expect(mainSource).toContain('writeBootstrapFile: false');
    expect(mainSource).toContain('quietSecrets: true');
    expect(mainSource).toContain('loadURL(started.bootstrapUrl)');
    expect(mainSource).not.toContain('unlockToken');
    expect(mainSource).toContain('configureBundledBrowserPath()');
    expect(mainSource).toContain("app.setPath('userData'");

    // Preload bridge must expose only minimal read-only metadata, never raw ipcRenderer or Node globals
    expect(preloadSource).toContain("contextBridge.exposeInMainWorld('scrennerDesktop'");
    expect(preloadSource).not.toContain('ipcRenderer');
    expect(preloadSource).not.toContain('child_process');
    expect(preloadSource).not.toContain('require(');
  });

  it('publishes complete SCRENNER OSS metadata and required scripts in package.json', () => {
    const pkg = JSON.parse(readProjectFile('package.json')) as {
      name: string;
      version: string;
      private?: boolean;
      main?: string;
      license?: string;
      author?: string;
      repository?: { type?: string; url?: string };
      homepage?: string;
      bugs?: { url?: string };
      keywords?: string[];
      scripts?: Record<string, string>;
      devDependencies?: Record<string, string>;
      overrides?: Record<string, string>;
    };

    expect(pkg.name).toBe('screnner-studio');
    expect(pkg.private).not.toBe(true);
    expect(pkg.main).toBe('dist-electron/main.js');
    expect(pkg.license).toBe('MIT');
    expect(pkg.author).toBe('SCRENNER Contributors');
    expect(pkg.repository?.url).toContain('screnner');
    expect(pkg.homepage).toContain('screnner');
    expect(pkg.bugs?.url).toContain('screnner');
    expect(Array.isArray(pkg.keywords) && pkg.keywords.length >= 5).toBe(true);

    const requiredScripts = [
      'dev',
      'build',
      'build:client',
      'build:server',
      'build:electron',
      'electron:compile',
      'start',
      'typecheck',
      'lint',
      'test',
      'prepackage:win',
      'package:win',
      'smoke:exe',
    ];
    for (const scriptName of requiredScripts) {
      expect(typeof pkg.scripts?.[scriptName]).toBe('string');
      expect(pkg.scripts?.[scriptName]?.trim().length).toBeGreaterThan(0);
    }

    expect(pkg.devDependencies?.electron).toBeDefined();
    expect(pkg.devDependencies?.['electron-builder']).toBeDefined();
    expect(pkg.overrides?.tar).toBeDefined();
  });

  it('configures packaging/electron-builder.yml, icon.ico, and .gitignore with unified SCRENNER branding', () => {
    const builderYml = readProjectFile('packaging/electron-builder.yml');
    const gitignore = readProjectFile('.gitignore');

    expect(builderYml).toContain('appId: com.screnner.studio');
    expect(builderYml).toContain('productName: SCRENNER');
    expect(builderYml).toContain('executableName: SCRENNER');
    expect(builderYml).toContain('output: release');
    expect(builderYml).toContain('node_modules/playwright/**/*');
    expect(builderYml).toContain('node_modules/playwright-core/**/*');
    expect(builderYml).toContain('dist-electron/**/*');
    expect(builderYml).toContain('dist-server/**/*');
    expect(builderYml).toContain('dist-client/**/*');
    expect(builderYml).toContain('from: packaging/playwright-browsers');
    expect(builderYml).toContain('to: playwright-browsers');
    expect(builderYml).toContain('icon: packaging/icons/icon.ico');
    expect(builderYml).toContain('SCRENNER-Setup-${version}.${ext}');
    expect(builderYml).toContain('SCRENNER-Portable-${version}.${ext}');

    // Check zero legacy Batch Screener branding across M3a files
    const filesToCheck = [
      'package.json',
      'packaging/electron-builder.yml',
      'electron/main.ts',
      'electron/preload.cts',
      'scripts/prepare-browser-runtime.mjs',
      'scripts/package-win.mjs',
      'scripts/smoke-exe.mjs',
    ];
    for (const relPath of filesToCheck) {
      const content = readProjectFile(relPath);
      expect(content, `Unexpected legacy branding in ${relPath}`).not.toMatch(/Batch\s+Screener/i);
    }

    // Verify ICO header (00 00 01 00)
    const icoBuf = fs.readFileSync(path.join(ROOT_DIR, 'packaging', 'icons', 'icon.ico'));
    expect(icoBuf.subarray(0, 4)).toEqual(Buffer.from([0x00, 0x00, 0x01, 0x00]));

    for (const ignoreEntry of [
      'node_modules/',
      'dist-client/',
      'dist-server/',
      'dist-electron/',
      'release/',
      'packaging/playwright-browsers/',
      '.screnner/',
    ]) {
      expect(gitignore).toContain(ignoreEntry);
    }
  });

  it('compiles dist-electron/main.js (ESM) and dist-electron/preload.cjs (CJS) cleanly when built', () => {
    const distMainPath = path.join(ROOT_DIR, 'dist-electron', 'main.js');
    const distPreloadPath = path.join(ROOT_DIR, 'dist-electron', 'preload.cjs');
    if (!fs.existsSync(distMainPath) || !fs.existsSync(distPreloadPath)) {
      return;
    }

    const compiledMain = fs.readFileSync(distMainPath, 'utf8');
    const compiledPreload = fs.readFileSync(distPreloadPath, 'utf8');

    expect(compiledMain).toContain('contextIsolation: true');
    expect(compiledMain).toContain('sandbox: true');
    expect(compiledPreload).toContain('require("electron")');
    expect(compiledPreload).toMatch(/exposeInMainWorld\(\s*['"]scrennerDesktop['"]/);
    expect(fs.existsSync(path.join(ROOT_DIR, 'dist-electron', 'server'))).toBe(false);
  });
});
