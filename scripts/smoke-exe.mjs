import { spawnSync } from 'node:child_process';
import path from 'node:path';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');

function main() {
  const vitestCli = path.join(ROOT_DIR, 'node_modules', 'vitest', 'vitest.mjs');
  const result = spawnSync(process.execPath, [vitestCli, 'run', 'tests/packaging/releaseArtifacts.test.ts'], {
    cwd: ROOT_DIR,
    stdio: 'inherit',
    env: {
      ...process.env,
      SCRENNER_REQUIRE_EXE_ARTIFACTS: '1',
    },
  });

  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

main();
