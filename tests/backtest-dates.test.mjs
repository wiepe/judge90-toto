import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('backtest uses the current draw formula and never trains or splits within a date', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'judge90-backtest-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(join(cwd, 'data'));
  const match = { home:'A', away:'B', date:'2026-09-01', score:'1-0' };
  const data = { leagues:[{ league:'J1', matches:[match, match, match] }] };
  writeFileSync(join(cwd, 'data/jleague_matches.json'), JSON.stringify(data));
  execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/backtest.mjs', import.meta.url))], { cwd });
  const report = JSON.parse(readFileSync(join(cwd, 'data/backtest.json')));
  const draw = .23 + (1 - 2 * .055) * .08;
  const home = (.5 + .055 * .55) * (1 - draw);
  for (const window of Object.values(report.results)) {
    assert.equal(window.baseline.matches, 3);
    assert.ok(Math.abs(window.baseline.logLoss + Math.log(home)) < 1e-12);
  }
});
