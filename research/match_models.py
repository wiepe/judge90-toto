"""Exploratory model suite. Forecasts never modify registered or production models.

History is scored league matches, not cups. Each row's covariates are frozen
before the day is consumed. Fit the learned regressions monthly in replay,
or once at the supplied cutoff for a new batch of fixtures.
"""
from collections import defaultdict, deque
from datetime import date, datetime, timedelta, timezone
from itertools import groupby
import math

import numpy as np
from scipy.optimize import minimize
from scipy.special import softmax, logsumexp

from evaluate import metrics
from models import Current, Elo, OUTCOMES, outcome, score_probabilities
from online_goals import OnlineGoals

JST = timezone(timedelta(hours=9))
NAMES = ('current', 'online_goals', 'logistic', 'draw_specialist', 'ensemble')


def _timestamp(value):
    ts = datetime.fromisoformat(str(value).replace('Z', '+00:00'))
    if ts.tzinfo is None:
        if len(str(value)) != 10:
            raise ValueError('Timezone required')
        ts = ts.replace(tzinfo=JST)
    return ts.astimezone(JST)


def _match(m):
    day = date.fromisoformat(m.get('match_date') or m['date'])
    season = int(str(m.get('season', day.year)).split('/')[0])
    if not m['home_team_id'] or not m['away_team_id'] or m['home_team_id'] == m['away_team_id']:
        raise ValueError('Two distinct team IDs required')
    return dict(m, season=season, date=day.isoformat())


def _confirmed(m, side, cutoff):
    count = m.get(side + '_absences')
    stamp = m.get(side + '_confirmed_at')
    if type(count) is not int or count < 0 or not stamp or len(str(stamp)) <= 10:
        return None
    try:
        observed = _timestamp(stamp)
    except ValueError:
        return None
    return count if observed <= cutoff else None


def _scenario(probs, features):
    # Sensitivity only. No multiplier for unknown status; no reward for no news.
    h, a = features['home_absences'], features['away_absences']
    if features['absences_trained'] or not (h or a):
        return None
    p = dict(probs)
    for k, n in [('1', h), ('2', a)]:
        p[k] *= math.exp(-.03 * min(n or 0, 3))
    return {k: v / sum(p.values()) for k, v in p.items()}


def _fit(x, labels, k):
    """L2-regularized softmax; constant column is not penalized."""
    y = np.eye(k)[labels]
    def objective(flat):
        w = flat.reshape(x.shape[1], k)
        z = x @ w
        logp = z - logsumexp(z, axis=1, keepdims=True)
        loss = -np.sum(y * logp) + 20 * np.sum(w[1:] ** 2)
        gradient = x.T @ (np.exp(logp) - y)
        gradient[1:] += 40 * w[1:]
        return loss, gradient.ravel()
    fit = minimize(objective, np.zeros(x.shape[1] * k), jac=True, method='L-BFGS-B')
    if not fit.success:
        raise RuntimeError(f'Logit fit failed: {fit.message}')
    return fit.x.reshape(x.shape[1], k)


class _State:
    def __init__(self):
        self.current, self.goals, self.elo = Current(), OnlineGoals(), Elo()
        self.games = defaultdict(lambda: deque(maxlen=20))
        self.samples = []
        self.weights = None
        self.absences_trained = False

    def inputs(self, m, cutoff):
        day = date.fromisoformat(m['date'])
        home, away = self.goals.expected(m)
        p = score_probabilities(home, away)
        base = self.current.predict(m)
        elo = self.elo.predict(m)
        f = dict(home_expected_goals=home, away_expected_goals=away)
        side_data, availability = [], []
        for side in ('home', 'away'):
            games = self.games[m[side + '_team_id']]
            rest = (day - games[-1][0]).days if games else None
            load = sum((day - d).days <= 14 for d, *_ in games)
            absent = _confirmed(m, side, cutoff)
            f[side + '_absences'] = absent
            f[side + '_rest_days'] = rest
            f[side + '_played_14d'] = load
            recent = list(games)[-8:]
            draw_rate = (sum(gf == ga for _, gf, ga in recent) + 2) / (len(recent) + 8)
            total = (sum(gf + ga for _, gf, ga in recent) + 20) / (len(recent) + 8)
            short = max(0, 6 - (rest if rest is not None else 7)) / 3
            side_data.append(np.array([short, (load - 2) / 2, (draw_rate - .25) * 4, total - 2.5]))
            availability.extend([min(3, absent or 0), int(absent is not None)])
        h, a = side_data
        balance = math.log(home / away)
        common = [1., float(m['league'] == 'J2'), float(m['league'] == 'J3'),
                  home + away - 2.5, abs(balance), 10 * (p['0'] - .26), *(h + a)]
        direction = [balance, math.log(elo['1'] / elo['2']), base['1'] - base['2'], *(h - a)]
        x = common + direction + availability
        xd = common + [abs(direction[1]), abs(direction[2]), *abs(h - a)] + availability
        return f, base, p, x, xd

    def train_day(self, games, day):
        pending = []
        for m in games:
            _, _, _, x, xd = self.inputs(m, _timestamp(day))
            pending.append((x, xd, OUTCOMES.index(outcome(m))))
        self.samples.extend(pending)
        for m in games:
            self.goals.update(m)
            self.current.update(m)
            self.elo.update(m)
            for side, other in [('home', 'away'), ('away', 'home')]:
                self.games[m[side + '_team_id']].append(
                    (date.fromisoformat(day), m[side + '_goals'], m[other + '_goals']))

    def fit(self):
        if len(self.samples) < 100:
            raise ValueError('Need 100 or more prior games to train')
        x, xd, y = map(np.asarray, zip(*self.samples))
        if len(set(y)) != 3:
            raise ValueError('Training set missing an outcome')
        # Require coverage and variation on each side before fitting absence terms.
        self.absences_trained = all(np.count_nonzero(x[:, j+1]) >= 100 and
                                    np.unique(x[x[:, j+1] == 1, j]).size > 1
                                    for j in (-4, -2))
        if not self.absences_trained:
            x[:, -4:] = xd[:, -4:] = 0
        self.weights = _fit(x, y, 3), _fit(xd, (y == 1).astype(int), 2)

    def predict(self, m, cutoff):
        f, base, p, x, xd = self.inputs(m, cutoff)
        f['absences_trained'] = self.absences_trained
        if not self.absences_trained:
            x[-4:] = xd[-4:] = [0] * 4
        multi, binary = self.weights
        logistic = dict(zip(OUTCOMES, map(float, softmax(x @ multi))))
        # Estimate draws separately, then preserve the conditional home:away odds.
        draw = float(softmax(xd @ binary)[1])
        home_win = (1 - draw) * logistic['1'] / (logistic['1'] + logistic['2'])
        specialist = {'1': home_win, '0': draw, '2': 1 - draw - home_win}
        blend = {k: (p[k] + logistic[k] + specialist[k]) / 3 for k in OUTCOMES}
        return dict(models=dict(zip(NAMES, [base, p, logistic, specialist, blend])),
                    features=f, scenario=_scenario(blend, f))


def _days(history, before):
    matches = sorted((_match(m) for m in history if m['date'] < before), key=lambda m: m['date'])
    for day, rows in groupby(matches, key=lambda m: m['date']):
        group = list(rows)
        if day >= before or len({m[s + '_team_id'] for m in group for s in ('home', 'away')}) != 2 * len(group):
            raise ValueError('Invalid date or duplicate team on a matchday')
        yield day, group


def forecast(history, fixtures, cutoff):
    ts = _timestamp(cutoff)
    today = ts.date().isoformat()
    games = [_match(m) for m in fixtures]
    for m in games:
        if m['date'] < today or (m['date'] == today and m.get('kickoff') and
                                ts >= _timestamp(today + 'T' + m['kickoff'] + '+09:00')):
            raise ValueError('Fixture already started')
    state = _State()
    for day, rows in _days(history, today):
        state.train_day(rows, day)
    state.fit()
    return [state.predict(m, ts) for m in games]


def historical(history, start='2024-01-01', end='2025-01-01'):
    result, month, state = [], None, _State()
    for day, rows in _days(history, end):
        if day >= start:
            if day[:7] != month:
                state.fit()
                month = day[:7]
            for m in rows:
                result.append(dict(state.predict(m, _timestamp(day)), match=m, actual=outcome(m)))
        state.train_day(rows, day)
    return result


def summary(rows):
    def score(group, name):
        values = [dict(p=r['models'][name], actual=r['actual']) for r in group]
        result = metrics(values)
        if values:
            result['draw_brier'] = sum((v['p']['0'] - int(v['actual'] == '0')) ** 2 for v in values) / len(values)
        return result
    leagues = sorted({r['match']['league'] for r in rows})
    return {name: dict(score(rows, name), by_league={
        league: score([r for r in rows if r['match']['league'] == league], name)
        for league in leagues}) for name in NAMES}


def attach_history(history, snapshots):
    """Join first eligible pre-day evidence per side, never treating silence as zero.

    Only live forecasts archived before JST midnight qualify. In particular the
    replayed first deployment cannot be used as historical injury evidence.
    """
    def key(m, day):
        return day, m['league'], m['home_team_id'], m['away_team_id']

    evidence = {}
    for snapshot in snapshots:
        if snapshot.get('replay') is not False or snapshot.get('availability') not in ('ok', 'partial'):
            continue
        cutoff = _timestamp(snapshot['cutoff'])
        generated = _timestamp(snapshot['generated_at'])
        for m in snapshot['matches']:
            day = m['match_date']
            if not cutoff <= generated < _timestamp(day):
                continue
            for side in ('home', 'away'):
                count = _confirmed(m, side, cutoff)
                if count is None:
                    continue
                index = key(m, day), side
                if index not in evidence or cutoff < evidence[index][0]:
                    evidence[index] = (cutoff, count, m[side + '_confirmed_at'])

    result = []
    for match in history:
        row = dict(match)
        for side in ('home', 'away'):
            index = key(match, match['date']), side
            if index in evidence:
                _, row[side + '_absences'], row[side + '_confirmed_at'] = evidence[index]
        result.append(row)
    return result
