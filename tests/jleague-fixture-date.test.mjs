import test from 'node:test';
import assert from 'node:assert/strict';
import { parseJLeagueFixtureDate, assertValidFixtureDates } from '../scripts/lib/jleague-fixture-date.mjs';

test('official 2026/27 dates work before and after the calendar-year rollover', () => {
  assert.deepEqual(parseJLeagueFixtureDate('26/12/12(土)'), { date: '2026-12-12' });
  assert.deepEqual(parseJLeagueFixtureDate('27/05/29(土)'), { date: '2027-05-29' });
  assert.deepEqual(parseJLeagueFixtureDate('27/06/06(日)'), { date: '2027-06-06' });
});
test('official unscheduled fixture remains present but is not treated as a played match', () => {
  const match = { ...parseJLeagueFixtureDate('未定'), score: null };
  assert.deepEqual(match, { date: null, date_pending: true, score: null });
  assert.doesNotThrow(() => assertValidFixtureDates([match], 'J1'));
  assert.throws(() => assertValidFixtureDates([{...match, score:'1-0'}], 'J1'), /invalid undated fixture/);
});
test('unexpected and impossible date values fail closed', () => {
  for (const invalid of ['', '調整中', '未定（仮）', '26/13/10(土)', '27/02/29(月)', '26/12/XX']) {
    assert.throws(() => parseJLeagueFixtureDate(invalid));
  }
  assert.throws(() => assertValidFixtureDates([{date:null,score:null}], 'J3'), /invalid undated fixture/);
  assert.throws(() => assertValidFixtureDates([{date:'2026-12-12',date_pending:true,score:null}], 'J3'), /invalid fixture date/);
});
