import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createSharedSuiteContext,
  disposeSharedSuiteContext,
  type E2ETag,
  type E2ETestCase,
  type E2ETier,
} from './harness.js';
import { TIER1_TESTS } from './tier1-features.e2e.js';
import { TIER2_TESTS } from './tier2-boundaries.e2e.js';
import { TIER3_TESTS } from './tier3-combinations.e2e.js';
import { TIER4_TESTS } from './tier4-scenarios.e2e.js';

interface CliOptions {
  readonly tier: 'all' | E2ETier;
  readonly baselineOnly: boolean;
  readonly filter: string;
  readonly json: boolean;
}

interface TestResultEntry {
  readonly id: string;
  readonly tier: E2ETier;
  readonly feature: string;
  readonly title: string;
  readonly tags: readonly E2ETag[];
  readonly status: 'passed' | 'failed' | 'skipped';
  readonly durationMs: number;
  readonly error?: string;
}

function parseCliArgs(argv: readonly string[]): CliOptions {
  let tier: 'all' | E2ETier = 'all';
  let baselineOnly = false;
  let filter = '';
  let json = false;

  for (const arg of argv) {
    if (arg === '--baseline-only') {
      baselineOnly = true;
    } else if (arg === '--json') {
      json = true;
    } else if (arg.startsWith('--tier=')) {
      const val = arg.slice('--tier='.length).toLowerCase();
      if (val === 'all') tier = 'all';
      else if (val === '1') tier = 1;
      else if (val === '2') tier = 2;
      else if (val === '3') tier = 3;
      else if (val === '4') tier = 4;
      else throw new Error(`Invalid --tier value "${val}". Expected 1|2|3|4|all.`);
    } else if (arg.startsWith('--filter=')) {
      filter = arg.slice('--filter='.length).toLowerCase();
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        'Usage: npx tsx tests/e2e-suite/run.ts [--tier=1|2|3|4|all] [--baseline-only] [--filter=<substr>] [--json]',
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  return { tier, baselineOnly, filter, json };
}

function isBaselineCompatible(test: E2ETestCase): boolean {
  return !test.tags.includes('M1') && !test.tags.includes('M2');
}

async function main(): Promise<void> {
  const opts = parseCliArgs(process.argv.slice(2));
  const allTests: readonly E2ETestCase[] = [...TIER1_TESTS, ...TIER2_TESTS, ...TIER3_TESTS, ...TIER4_TESTS];

  const tierFiltered = allTests.filter((t) => {
    if (opts.tier !== 'all' && t.tier !== opts.tier) return false;
    if (opts.filter) {
      const hay = `${t.id} ${t.feature} ${t.title}`.toLowerCase();
      if (!hay.includes(opts.filter)) return false;
    }
    return true;
  });

  const toRun = opts.baselineOnly ? tierFiltered.filter(isBaselineCompatible) : tierFiltered;
  const skipped = opts.baselineOnly ? tierFiltered.filter((t) => !isBaselineCompatible(t)) : [];

  const thisDir = path.dirname(fileURLToPath(import.meta.url));
  const projectRoot = path.resolve(thisDir, '../..');

  if (!opts.json) {
    console.log(
      `[SCRENNER E2E] Running ${toRun.length} test(s) (skipped=${skipped.length}, tier=${String(opts.tier)}, baselineOnly=${String(opts.baselineOnly)})`,
    );
  }

  const results: TestResultEntry[] = [];
  for (const s of skipped) {
    results.push({
      id: s.id,
      tier: s.tier,
      feature: s.feature,
      title: s.title,
      tags: s.tags,
      status: 'skipped',
      durationMs: 0,
    });
  }

  const suiteStart = Date.now();
  const ctx = await createSharedSuiteContext(projectRoot);

  try {
    if (!opts.json) {
      console.log(
        `[SCRENNER E2E] Server: ${ctx.server.baseUrl} | Fixtures: ${ctx.fixtures.baseUrl} | DataDir: ${ctx.server.dataDir}`,
      );
    }

    for (const test of toRun) {
      const started = Date.now();
      try {
        await test.run(ctx);
        const durationMs = Date.now() - started;
        results.push({
          id: test.id,
          tier: test.tier,
          feature: test.feature,
          title: test.title,
          tags: test.tags,
          status: 'passed',
          durationMs,
        });
        if (!opts.json) {
          console.log(`  PASS [${test.id}] (${test.tags.join(',')}) ${test.title} (${durationMs}ms)`);
        }
      } catch (err) {
        const durationMs = Date.now() - started;
        const message = err instanceof Error ? err.message : String(err);
        results.push({
          id: test.id,
          tier: test.tier,
          feature: test.feature,
          title: test.title,
          tags: test.tags,
          status: 'failed',
          durationMs,
          error: message,
        });
        if (!opts.json) {
          console.error(`  FAIL [${test.id}] (${test.tags.join(',')}) ${test.title} (${durationMs}ms)\n    -> ${message}`);
        }
      }
    }
  } finally {
    await disposeSharedSuiteContext(ctx);
  }

  const totalDurationMs = Date.now() - suiteStart;
  const passed = results.filter((r) => r.status === 'passed').length;
  const failed = results.filter((r) => r.status === 'failed').length;
  const skippedCount = results.filter((r) => r.status === 'skipped').length;

  const byTier: Record<string, { passed: number; failed: number; skipped: number }> = {};
  for (const tierNum of [1, 2, 3, 4] as const) {
    const items = results.filter((r) => r.tier === tierNum);
    byTier[`tier${tierNum}`] = {
      passed: items.filter((r) => r.status === 'passed').length,
      failed: items.filter((r) => r.status === 'failed').length,
      skipped: items.filter((r) => r.status === 'skipped').length,
    };
  }

  const byTag: Record<E2ETag, { passed: number; failed: number; skipped: number }> = {
    baseline: { passed: 0, failed: 0, skipped: 0 },
    M1: { passed: 0, failed: 0, skipped: 0 },
    M2: { passed: 0, failed: 0, skipped: 0 },
  };
  for (const r of results) {
    for (const tag of r.tags) {
      byTag[tag][r.status] += 1;
    }
  }

  if (opts.json) {
    console.log(
      JSON.stringify(
        {
          total: results.length,
          passed,
          failed,
          skipped: skippedCount,
          durationMs: totalDurationMs,
          byTier,
          byTag,
          failures: results.filter((r) => r.status === 'failed'),
          results,
        },
        null,
        2,
      ),
    );
  } else {
    console.log('\n=== SCRENNER E2E Summary ===');
    console.log(`Total: ${results.length} | Passed: ${passed} | Failed: ${failed} | Skipped: ${skippedCount} | Time: ${(totalDurationMs / 1000).toFixed(1)}s`);
    console.log('By Tier:', JSON.stringify(byTier));
    console.log('By Tag :', JSON.stringify(byTag));
    if (failed > 0) {
      console.log('\nFailed Tests:');
      for (const f of results.filter((r) => r.status === 'failed')) {
        console.log(` - ${f.id} [${f.tags.join(',')}]: ${f.error ?? 'Unknown error'}`);
      }
    }
  }

  process.exitCode = failed > 0 ? 1 : 0;
}

main().catch((err) => {
  console.error('[SCRENNER E2E] Fatal runner error:', err);
  process.exitCode = 1;
});
