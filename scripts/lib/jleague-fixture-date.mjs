// The official fixture list can include legitimate games whose dates are still undecided.
// Keep those fixtures in the 380-match season, but never mistake an unrecognized date for a valid TBD.
export function parseJLeagueFixtureDate(text) {
  const value = String(text ?? '').trim();
  if (value === '未定') return { date: null, date_pending: true };

  const match = /^(\d{2})\/(\d{2})\/(\d{2})(?:\([^)]*\))?$/.exec(value);
  if (!match) throw new Error('Unrecognized J.League fixture date: ' + value.slice(0, 40));

  const year = 2000 + Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() + 1 !== month || parsed.getUTCDate() !== day) {
    throw new Error('Invalid J.League fixture calendar date: ' + value.slice(0, 40));
  }
  return { date: `${year}-${match[2]}-${match[3]}` };
}

export function assertValidFixtureDates(matches, league) {
  for (const match of matches) {
    if (match.date === null) {
      if (match.date_pending !== true || match.score !== null) {
        throw new Error(`${league}: invalid undated fixture`);
      }
    } else if (typeof match.date !== 'string' || match.date_pending === true) {
      throw new Error(`${league}: invalid fixture date`);
    }
  }
}
