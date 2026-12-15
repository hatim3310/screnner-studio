import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const BROWSERS_JSON_PATH = path.join(ROOT_DIR, 'node_modules', 'playwright-core', 'browsers.json');
const STAGE_ROOT = path.join(ROOT_DIR, 'packaging', 'playwright-browsers');

function readHeadlessShellRevision() {
  if (!fs.existsSync(BROWSERS_JSON_PATH)) {
    throw new Error(`Missing playwright-core browsers.json at ${BROWSERS_JSON_PATH}. Run npm install first.`);
  }
  const parsed = JSON.parse(fs.readFileSync(BROWSERS_JSON_PATH, 'utf8'));
  const entry = Array.isArray(parsed.browsers)
    ? parsed.browsers.find((item) => item && item.name === 'chromium-headless-shell')
    : undefined;
  if (!entry || typeof entry.revision !== 'string' || entry.revision.trim() === '') {
    throw new Error('Could not find chromium-headless-shell revision in playwright-core/browsers.json');
  }
  return entry.revision.trim();
}

function getSearchRoots() {
  const roots = [];
  const envRoot = process.env.PLAYWRIGHT_BROWSERS_PATH?.trim();
  if (envRoot && envRoot !== '0') {
    roots.push(path.resolve(envRoot));
  }
  const localAppData = process.env.LOCALAPPDATA?.trim() || path.join(os.homedir(), 'AppData', 'Local');
  roots.push(path.join(localAppData, 'ms-playwright'));
  return roots;
}

function findInstalledShellDir(dirName) {
  for (const root of getSearchRoots()) {
    const candidateDir = path.join(root, dirName);
    const exePath = path.join(candidateDir, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe');
    if (fs.existsSync(exePath)) {
      return candidateDir;
    }
  }
  return null;
}

function ensureHeadlessShellInstalled(dirName) {
  const existing = findInstalledShellDir(dirName);
  if (existing) {
    return existing;
  }

  process.stdout.write(`Installing Playwright chromium-headless-shell (${dirName})...\n`);
  const playwrightCli = path.join(ROOT_DIR, 'node_modules', 'playwright', 'cli.js');
  const result = spawnSync(process.execPath, [playwrightCli, 'install', 'chromium-headless-shell'], {
    cwd: ROOT_DIR,
    stdio: 'inherit',
  });

  if (result.status !== 0) {
    throw new Error(`Failed to install chromium-headless-shell (exit code ${String(result.status)}).`);
  }

  const installed = findInstalledShellDir(dirName);
  if (!installed) {
    throw new Error(`chromium-headless-shell installed, but ${dirName} was not found in Playwright cache.`);
  }
  return installed;
}

function main() {
  const revision = readHeadlessShellRevision();
  const dirName = `chromium_headless_shell-${revision}`;
  const stagedDir = path.join(STAGE_ROOT, dirName);
  const stagedExe = path.join(stagedDir, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe');

  const sourceDir = ensureHeadlessShellInstalled(dirName);

  // Clean out stale revisions in packaging/playwright-browsers
  fs.mkdirSync(STAGE_ROOT, { recursive: true });
  for (const entry of fs.readdirSync(STAGE_ROOT)) {
    if (entry !== dirName) {
      fs.rmSync(path.join(STAGE_ROOT, entry), { recursive: true, force: true });
    }
  }

  fs.rmSync(stagedDir, { recursive: true, force: true });
  fs.cpSync(sourceDir, stagedDir, {
    recursive: true,
    filter: (src) => path.basename(src).toLowerCase() !== 'debug.log',
  });

  if (!fs.existsSync(stagedExe)) {
    throw new Error(`Staged browser executable missing at ${stagedExe}`);
  }

  const stats = fs.statSync(stagedExe);
  process.stdout.write(
    `Prepared Playwright runtime ${dirName} at ${stagedDir} (${stats.size} bytes exe).\n`,
  );
}

main();
