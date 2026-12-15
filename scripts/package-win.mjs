import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const RELEASE_DIR = path.join(ROOT_DIR, 'release');

function runNodeScript(scriptPath, args, extraEnv = {}) {
  const result = spawnSync(process.execPath, [scriptPath, ...args], {
    cwd: ROOT_DIR,
    stdio: 'inherit',
    env: {
      ...process.env,
      ...extraEnv,
    },
  });

  if (result.status !== 0) {
    throw new Error(`Command "${scriptPath} ${args.join(' ')}" failed with exit code ${String(result.status)}.`);
  }
}

function ensurePrepackaged() {
  const requiredOutputs = [
    path.join(ROOT_DIR, 'dist-electron', 'main.js'),
    path.join(ROOT_DIR, 'dist-electron', 'preload.cjs'),
    path.join(ROOT_DIR, 'dist-server', 'server', 'index.js'),
    path.join(ROOT_DIR, 'dist-client', 'index.html'),
    path.join(ROOT_DIR, 'packaging', 'playwright-browsers'),
  ];

  const missing = requiredOutputs.filter((item) => !fs.existsSync(item));
  if (missing.length === 0) {
    return;
  }

  const npmCli = process.env.npm_execpath;
  if (npmCli && fs.existsSync(npmCli)) {
    runNodeScript(npmCli, ['run', 'prepackage:win']);
    return;
  }

  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const cmdArgs = process.platform === 'win32' ? ['/d', '/s', '/c', `${npmCmd} run prepackage:win`] : ['run', 'prepackage:win'];
  const cmdBin = process.platform === 'win32' ? 'cmd.exe' : npmCmd;
  const result = spawnSync(cmdBin, cmdArgs, {
    cwd: ROOT_DIR,
    stdio: 'inherit',
  });
  if (result.status !== 0) {
    throw new Error(`prepackage:win failed with exit code ${String(result.status)}.`);
  }
}

function main() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  const version = typeof pkg.version === 'string' ? pkg.version : '1.0.0';
  const electronBuilderCli = path.join(ROOT_DIR, 'node_modules', 'electron-builder', 'cli.js');

  ensurePrepackaged();

  runNodeScript(
    electronBuilderCli,
    ['--config', 'packaging/electron-builder.yml', '--win', '--publish', 'never'],
    { CSC_IDENTITY_AUTO_DISCOVERY: 'false' },
  );

  const expectedArtifacts = [
    path.join(RELEASE_DIR, `SCRENNER-Setup-${version}.exe`),
    path.join(RELEASE_DIR, `SCRENNER-Portable-${version}.exe`),
    path.join(RELEASE_DIR, 'win-unpacked', 'SCRENNER.exe'),
  ];

  for (const artifact of expectedArtifacts) {
    if (!fs.existsSync(artifact)) {
      throw new Error(`Expected release artifact not found: ${artifact}`);
    }
    const sizeMb = (fs.statSync(artifact).size / (1024 * 1024)).toFixed(2);
    process.stdout.write(`Verified artifact: ${path.relative(ROOT_DIR, artifact)} (${sizeMb} MB)\n`);
  }
}

main();
