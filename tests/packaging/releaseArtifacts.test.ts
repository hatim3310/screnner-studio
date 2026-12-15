import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT_DIR = path.resolve(import.meta.dirname, '../..');
const RELEASE_DIR = path.join(ROOT_DIR, 'release');

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8')) as {
  version: string;
};

const setupExePath = path.join(RELEASE_DIR, `SCRENNER-Setup-${pkg.version}.exe`);
const portableExePath = path.join(RELEASE_DIR, `SCRENNER-Portable-${pkg.version}.exe`);
const unpackedExePath = path.join(RELEASE_DIR, 'win-unpacked', 'SCRENNER.exe');

const requireArtifacts = process.env.SCRENNER_REQUIRE_EXE_ARTIFACTS === '1';
const hasReleaseArtifacts =
  fs.existsSync(setupExePath) && fs.existsSync(portableExePath) && fs.existsSync(unpackedExePath);

function parsePeHeader(filePath: string): { magic: string; peSignature: string; machine: number; sizeBytes: number } {
  const buf = fs.readFileSync(filePath);
  expect(buf.length, `${filePath} is unexpectedly empty`).toBeGreaterThan(64);
  const magic = buf.subarray(0, 2).toString('ascii');
  expect(magic).toBe('MZ');

  const peOffset = buf.readUInt32LE(0x3c);
  expect(peOffset + 6).toBeLessThan(buf.length);
  const peSignature = buf.subarray(peOffset, peOffset + 4).toString('latin1');
  expect(peSignature).toBe('PE\0\0');

  const machine = buf.readUInt16LE(peOffset + 4);
  return {
    magic,
    peSignature,
    machine,
    sizeBytes: buf.length,
  };
}

function readHeadlessShellDirName(): string {
  const browsersJson = JSON.parse(
    fs.readFileSync(path.join(ROOT_DIR, 'node_modules', 'playwright-core', 'browsers.json'), 'utf8'),
  ) as { browsers: Array<{ name: string; revision: string }> };
  const entry = browsersJson.browsers.find((b) => b.name === 'chromium-headless-shell');
  if (!entry) {
    throw new Error('chromium-headless-shell entry missing in browsers.json');
  }
  return `chromium_headless_shell-${entry.revision}`;
}

describe.skipIf(!requireArtifacts && !hasReleaseArtifacts)('M3a Release Artifacts & Windows .exe Smoke Test', () => {
  it('validates PE headers and bundled resources for Setup, Portable, and win-unpacked .exe binaries', () => {
    const unpackedPe = parsePeHeader(unpackedExePath);
    expect(unpackedPe.machine).toBe(0x8664); // x64
    expect(unpackedPe.sizeBytes).toBeGreaterThan(10 * 1024 * 1024);

    const setupPe = parsePeHeader(setupExePath);
    expect([0x014c, 0x8664]).toContain(setupPe.machine);
    expect(setupPe.sizeBytes).toBeGreaterThan(50 * 1024 * 1024);

    const portablePe = parsePeHeader(portableExePath);
    expect([0x014c, 0x8664]).toContain(portablePe.machine);
    expect(portablePe.sizeBytes).toBeGreaterThan(50 * 1024 * 1024);

    const resourcesDir = path.join(RELEASE_DIR, 'win-unpacked', 'resources');
    expect(fs.existsSync(path.join(resourcesDir, 'app.asar'))).toBe(true);
    expect(fs.existsSync(path.join(resourcesDir, 'icon.ico'))).toBe(true);
    expect(
      fs.existsSync(path.join(resourcesDir, 'app.asar.unpacked', 'node_modules', 'playwright-core')),
    ).toBe(true);

    const shellDirName = readHeadlessShellDirName();
    const bundledBrowserExe = path.join(
      resourcesDir,
      'playwright-browsers',
      shellDirName,
      'chrome-headless-shell-win64',
      'chrome-headless-shell.exe',
    );
    expect(fs.existsSync(bundledBrowserExe)).toBe(true);
    const browserPe = parsePeHeader(bundledBrowserExe);
    expect(browserPe.machine).toBe(0x8664);
    expect(browserPe.sizeBytes).toBeGreaterThan(1024 * 1024);
  });

  it('launches win-unpacked/SCRENNER.exe in SCRENNER_SMOKE_TEST=1 mode with isolated data dir and zero disk secret leaks', () => {
    const realLocalAppData =
      process.env.LOCALAPPDATA?.trim() || path.join(os.homedir(), 'AppData', 'Local');
    const realScrennerDir = path.join(realLocalAppData, 'SCRENNER');
    const existedBefore = fs.existsSync(realScrennerDir);
    const mtimeBefore = existedBefore ? fs.statSync(realScrennerDir).mtimeMs : null;

    const isolatedRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'screnner-exe-smoke-'));
    const isolatedDataDir = path.join(isolatedRoot, 'data');
    const isolatedUserDataDir = path.join(isolatedRoot, 'userdata');
    const isolatedLocalAppData = path.join(isolatedRoot, 'localappdata');
    const isolatedAppData = path.join(isolatedRoot, 'appdata');

    try {
      const result = spawnSync(unpackedExePath, [], {
        cwd: os.tmpdir(),
        encoding: 'utf8',
        timeout: 45_000,
        env: {
          ...process.env,
          SCRENNER_SMOKE_TEST: '1',
          SCRENNER_DATA_DIR: isolatedDataDir,
          SCRENNER_USER_DATA_DIR: isolatedUserDataDir,
          LOCALAPPDATA: isolatedLocalAppData,
          APPDATA: isolatedAppData,
        },
      });

      expect(result.error).toBeUndefined();
      expect(result.status, `stderr: ${result.stderr}\nstdout: ${result.stdout}`).toBe(0);

      const combinedOutput = `${result.stdout}\n${result.stderr}`;
      expect(combinedOutput).not.toContain('/auth/bootstrap?token=');
      expect(combinedOutput).not.toContain('unlockToken');

      const lines = result.stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.startsWith('{') && line.endsWith('}'));
      expect(lines.length).toBeGreaterThan(0);

      const summary = JSON.parse(lines[lines.length - 1] ?? '{}') as {
        ok?: boolean;
        port?: number;
        title?: string;
        dataDir?: string;
        bootstrapFileWritten?: boolean;
        authenticated?: boolean;
        rootMounted?: boolean;
        hasDesktopBridge?: boolean;
        playwrightBrowsersPathConfigured?: boolean;
      };

      expect(summary.ok).toBe(true);
      expect(typeof summary.port).toBe('number');
      expect(summary.port).toBeGreaterThan(0);
      expect(summary.title).toContain('SCRENNER');
      expect(summary.dataDir).toBe(isolatedDataDir);
      expect(summary.bootstrapFileWritten).toBe(false);
      expect(summary.authenticated).toBe(true);
      expect(summary.rootMounted).toBe(true);
      expect(summary.hasDesktopBridge).toBe(true);
      expect(summary.playwrightBrowsersPathConfigured).toBe(true);

      // Verify SQLite DB and session.token were isolated to temp dir, and bootstrap.url was never written
      expect(fs.existsSync(path.join(isolatedDataDir, 'screnner.db'))).toBe(true);
      expect(fs.existsSync(path.join(isolatedDataDir, 'session.token'))).toBe(true);
      expect(fs.existsSync(path.join(isolatedDataDir, 'bootstrap.url'))).toBe(false);

      // Verify user's real %LOCALAPPDATA%\SCRENNER was completely untouched
      const existsAfter = fs.existsSync(realScrennerDir);
      expect(existsAfter).toBe(existedBefore);
      if (existedBefore) {
        expect(fs.statSync(realScrennerDir).mtimeMs).toBe(mtimeBefore);
      }
    } finally {
      fs.rmSync(isolatedRoot, { recursive: true, force: true });
    }
  }, 60_000);
});
