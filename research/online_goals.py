"""Development-only challenger. Run python research/online_goals.py.

Never touches production tips or the preregistered prospective study. Use the
archived 2022–23 leagues for warm-up, then assess 2024 one day at a time.
"""
from collections import defaultdict
from itertools import groupby
import json
import math

from evaluate import load_matches, summarize
from models import Current, LeagueMean, outcome, score_probabilities


class OnlineGoals:
    """Opponent-adjusted log scoring rates with shrinkage and capped innovations."""

    def __init__(self):
        self.ratings = {}
        # Prior equivalent to 60 matches, separated by venue and league.
        self.rates = defaultdict(lambda: [81, 69, 60])

    def rating(self, match, side):
        key = match['league'], match[side + '_team_id']
        season, attack, defence = self.ratings.get(key, (match['season'], 0., 0.))
        retention = .65 ** (match['season'] - season)
        return attack * retention, defence * retention

    def expected(self, match):
        ha, hd = self.rating(match, 'home')
        aa, ad = self.rating(match, 'away')
        home, away, n = self.rates[match['league']]
        return home / n * math.exp(ha - ad), away / n * math.exp(aa - hd)

    def predict(self, match):
        return score_probabilities(*self.expected(match))

    def update(self, match):
        home, away = self.expected(match)
        h, a = match['home_goals'], match['away_goals']
        # Surprise is measured against the same pre-match ratings for both clubs.
        def innovation(goals, expected):
            return .029 * max(-2.5, min(2.5, goals - expected))

        dh, da = innovation(h, home), innovation(a, away)
        for side, attack_err, conceded_err in [('home', dh, da), ('away', da, dh)]:
            attack, defence = self.rating(match, side)
            key = match['league'], match[side + '_team_id']
            self.ratings[key] = (match['season'], .988 * attack + attack_err,
                                 .988 * defence - conceded_err)
        rates = self.rates[match['league']]
        rates[0] += h
        rates[1] += a
        rates[2] += 1


def walk(matches):
    models = {'current': Current(), 'league_mean': LeagueMean(), 'online_goals': OnlineGoals()}
    rows = {key: [] for key in models}
    previous = ''
    for day, games in groupby(matches, key=lambda m: m['date']):
        group = list(games)
        if day <= previous or not '2022' <= day[:4] <= '2024':
            raise ValueError('Only chronological 2022–2024 development data allowed')
        previous = day
        if day.startswith('2024'):
            for match in group:
                for key, model in models.items():
                    rows[key].append(dict(id=match['id'], league=match['league'], date=day,
                                          p=model.predict(match), actual=outcome(match)))
        for match in group:
            for model in models.values():
                model.update(match)
    return rows


def report():
    matches, _ = load_matches()
    rows = walk(m for m in matches if m['date'] < '2025-01-01')
    return {'scope': '2024 development only', 'production_model_changed': False,
            'comparison': {k: summarize(v) for k, v in rows.items()}}


if __name__ == '__main__':
    print(json.dumps(report(), indent=2, allow_nan=False))
