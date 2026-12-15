import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createConfig, getAllowedAppPorts } from '../../server/config.js';
import { discoverBrowserExecutable } from '../../server/engine/captureEngine.js';
import { isMainModule, startServer } from '../../server/index.js';

describe('Runtime Portability, startServer & Browser Discovery', () => {
  const tempDirs: string[] = [];

  const makeTmpDir = (prefix: string) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    delete process.env.SCRENNER_PORT;
    delete process.env.SCRENNER_DATA_DIR;
    delete process.env.SCRENNER_PACKAGED;
    delete process.env.SCRENNER_BROWSER_PATH;
    vi.restoreAllMocks();

    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('createConfig supports SCRENNER_PORT=0, packaged LOCALAPPDATA path, and production devClientPort gating', () => {
    const customData = makeTmpDir('screnner-cfg-');
    process.env.SCRENNER_PORT = '0';
    process.env.SCRENNER_DATA_DIR = customData;

    const cfg = createConfig({ isProduction: true });
    expect(cfg.port).toBe(0);
    expect(cfg.dataDir).toBe(customData);
    expect(cfg.host).toBe('127.0.0.1');
    expect(getAllowedAppPorts({ port: 4177, devClientPort: 5173, isProduction: true })).toEqual([4177]);
    expect(getAllowedAppPorts({ port: 4177, devClientPort: 5173, isProduction: false })).toEqual([4177, 5173]);

    if (process.platform === 'win32') {
      delete process.env.SCRENNER_DATA_DIR;
      process.env.SCRENNER_PACKAGED = '1';
      const packagedDataRoot = makeTmpDir('screnner-localappdata-');
      const prevLocalAppData = process.env.LOCALAPPDATA;
      process.env.LOCALAPPDATA = packagedDataRoot;
      try {
        const pkgCfg = createConfig({ isProduction: true });
        expect(pkgCfg.dataDir).toBe(path.join(packagedDataRoot, 'SCRENNER'));
      } finally {
        if (prevLocalAppData === undefined) delete process.env.LOCALAPPDATA;
        else process.env.LOCALAPPDATA = prevLocalAppData;
      }
    }
  });

  it('startServer binds ephemeral port 0, updates Host/Origin guards dynamically, and supports quiet in-memory bootstrap mode', async () => {
    const tmpDir = makeTmpDir('screnner-start-0-');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    const started = await startServer({
      port: 0,
      dataDir: tmpDir,
      isProduction: true,
      writeBootstrapFile: false,
      quietSecrets: true,
    });

    try {
      expect(started.port).toBeGreaterThan(0);
      expect(started.config.port).toBe(started.port);
      expect(started.bootstrapUrl).toContain(`http://127.0.0.1:${started.port}/auth/bootstrap?token=`);
      expect(started.unlockToken.length).toBeGreaterThanOrEqual(16);

      // No bootstrap.url written to disk and no secrets printed to stdout
      expect(fs.existsSync(path.join(tmpDir, 'bootstrap.url'))).toBe(false);
      const printed = logSpy.mock.calls.flat().join('\n');
      expect(printed).not.toContain(started.unlockToken);
      expect(printed).not.toContain('token=');

      // Dynamic bound port is accepted, 5173 is rejected in production
      const okRes = await request(started.app)
        .get('/api/auth/status')
        .set('Host', `127.0.0.1:${started.port}`);
      expect(okRes.status).toBe(200);

      const devPortRejected = await request(started.app)
        .get('/api/auth/status')
        .set('Host', '127.0.0.1:5173');
      expect(devPortRejected.status).toBe(403);
    } finally {
      await started.close();
      // Verify idempotent close()
      await started.close();
    }
  });

  it('startServer falls back to an ephemeral port when requested port is occupied (EADDRINUSE)', async () => {
    const blocker = net.createServer();
    await new Promise<void>((resolve) => blocker.listen(0, '127.0.0.1', () => resolve()));
    const addr = blocker.address();
    const occupiedPort = addr && typeof addr === 'object' ? addr.port : 0;
    expect(occupiedPort).toBeGreaterThan(0);

    const tmpDir = makeTmpDir('screnner-fallback-');
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const started = await startServer({
      port: occupiedPort,
      dataDir: tmpDir,
      isProduction: true,
      writeBootstrapFile: false,
      quietSecrets: true,
    });

    try {
      expect(started.port).toBeGreaterThan(0);
      expect(started.port).not.toBe(occupiedPort);
      expect(started.config.port).toBe(started.port);
    } finally {
      await started.close();
      await new Promise<void>((resolve) => blocker.close(() => resolve()));
    }
  });

  it('isMainModule handles Windows case-insensitive paths and returns false when imported', () => {
    expect(isMainModule()).toBe(false);
    expect(
      isMainModule(
        'file:///C:/Users/LEGION/Desktop/SCRENNER/dist-server/server/index.js',
        'c:\\users\\legion\\desktop\\screnner\\dist-server\\server\\index.js',
        'win32',
      ),
    ).toBe(true);
    expect(
      isMainModule(
        'file:///C:/Users/LEGION/Desktop/SCRENNER/dist-server/server/index.js',
        'c:\\users\\legion\\desktop\\screnner\\electron\\main.js',
        'win32',
      ),
    ).toBe(false);
  });

  it('discoverBrowserExecutable resolves explicit override, Playwright headless shell, Registry App Paths, and EdgeCore versions', async () => {
    const tmpDir = makeTmpDir('screnner-browser-');
    const customExe = path.join(tmpDir, 'custom-browser.exe');
    fs.writeFileSync(customExe, 'exe');

    // Tier 1: Explicit override works and missing explicit override throws
    expect(await discoverBrowserExecutable(customExe)).toBe(path.resolve(customExe));
    await expect(discoverBrowserExecutable(path.join(tmpDir, 'missing.exe'))).rejects.toThrow(
      /Configured browser executable not found/,
    );

    // Tier 2: PLAYWRIGHT_BROWSERS_PATH prefers newest chromium_headless_shell
    const headlessShellOld = path.join(tmpDir, 'pw', 'chromium_headless_shell-1100', 'chrome-headless-shell-win64', 'chrome-headless-shell.exe');
    const headlessShellNew = path.join(tmpDir, 'pw', 'chromium_headless_shell-1260', 'chrome-headless-shell-win64', 'chrome-headless-shell.exe');
    const regularChromium = path.join(tmpDir, 'pw', 'chromium-1260', 'chrome-win64', 'chrome.exe');
    const existingSet = new Set([headlessShellOld, headlessShellNew, regularChromium]);

    const tier2 = await discoverBrowserExecutable(undefined, {
      platform: 'win32',
      env: { PLAYWRIGHT_BROWSERS_PATH: path.join(tmpDir, 'pw') },
      fileExists: (p) => existingSet.has(p),
      readDir: (d) =>
        d === path.join(tmpDir, 'pw')
          ? ['chromium-1260', 'chromium_headless_shell-1100', 'chromium_headless_shell-1260']
          : [],
      playwrightExecutablePath: () => '',
      regQueryDefaultValue: async () => undefined,
    });
    expect(tier2).toBe(headlessShellNew);

    // Tier 3: Windows Registry App Paths
    const edgeRegExe = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
    const tier3 = await discoverBrowserExecutable(undefined, {
      platform: 'win32',
      env: { LOCALAPPDATA: path.join(tmpDir, 'none') },
      fileExists: (p) => p === edgeRegExe,
      readDir: () => [],
      playwrightExecutablePath: () => '',
      regQueryDefaultValue: async (key) => (key.includes('msedge.exe') ? edgeRegExe : undefined),
    });
    expect(tier3).toBe(edgeRegExe);

    // Tier 4: EdgeCore versioned subdirectories (numeric descending sort)
    const edgeCoreBase = 'C:\\Program Files (x86)\\Microsoft\\EdgeCore';
    const edgeCoreNew = path.win32.join(edgeCoreBase, '135.0.3179.10', 'msedge.exe');
    const edgeCoreOld = path.win32.join(edgeCoreBase, '99.0.100.1', 'msedge.exe');
    const tier4 = await discoverBrowserExecutable(undefined, {
      platform: 'win32',
      env: { 'ProgramFiles(x86)': 'C:\\Program Files (x86)', ProgramFiles: 'C:\\Program Files' },
      fileExists: (p) => p === edgeCoreNew || p === edgeCoreOld,
      readDir: (d) => (d === edgeCoreBase ? ['99.0.100.1', '135.0.3179.10'] : []),
      playwrightExecutablePath: () => '',
      regQueryDefaultValue: async () => undefined,
    });
    expect(tier4).toBe(edgeCoreNew);
  });
});
