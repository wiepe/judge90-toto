import json
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'research'))
from evaluate import load_matches
from match_models import NAMES, attach_history, forecast, historical, summary


class MatchModelsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.history, _ = load_matches()
        cls.training = cls.history[:190]
        cls.game = cls.history[220]
        cls.cutoff = cls.game['date'] + 'T09:00:00+09:00'

    def test_pre_match_only_and_identity(self):
        rows = forecast(self.history, [self.game], self.cutoff)
        before = [m for m in self.history if m['date'] < self.game['date']]
        self.assertEqual(rows, forecast(before, [dict(self.game, home_goals=99)], self.cutoff))
        self.assertEqual(set(rows[0]['models']), set(NAMES))
        for p in rows[0]['models'].values():
            self.assertAlmostEqual(sum(p.values()), 1)
            self.assertTrue(all(0 < x < 1 for x in p.values()))
        with self.assertRaises(ValueError):
            forecast(before, [self.game], self.game['date'] + 'T23:59+09:00')
        with self.assertRaises(ValueError):
            forecast(before + before[:1], [self.game], self.cutoff)

    def test_absence_evidence_and_bounded_sensitivity(self):
        rows = forecast(self.training, [dict(self.game, home_absences=number, home_confirmed_at=stamp)
                                       for number, stamp in [(2, self.cutoff), (2, '2030-01-01T00:00Z'),
                                                             (2, None), (4, self.cutoff), (3, self.cutoff)]],
                        self.cutoff)
        for r in rows:
            self.assertEqual(r['models'], rows[0]['models'])
            self.assertFalse(r['features']['absences_trained'])
        self.assertLess(rows[0]['scenario']['1'], rows[0]['models']['ensemble']['1'])
        self.assertAlmostEqual(sum(rows[0]['scenario'].values()), 1)
        self.assertEqual(rows[3]['scenario'], rows[4]['scenario'])
        for r in rows[1:3]:
            self.assertIsNone(r['features']['home_absences'])
            self.assertIsNone(r['scenario'])

    def test_training_coverage(self):
        samples = [dict(m, home_absences=i % 2 + 1, away_absences=i % 3 + 1,
                        home_confirmed_at='2022-01-01T00:00Z', away_confirmed_at='2022-01-01T00:00Z')
                   for i, m in enumerate(self.training)]
        rows = forecast(samples, [self.game, dict(self.game, home_absences=2, home_confirmed_at=self.cutoff)],
                        self.cutoff)
        self.assertTrue(rows[0]['features']['absences_trained'])
        self.assertIsNone(rows[1]['scenario'])
        self.assertNotEqual(rows[0]['models']['logistic'], rows[1]['models']['logistic'])

    def test_2024_walk_forward(self):
        rows = historical(self.history)
        report = summary(rows)
        json.dumps(report, allow_nan=False)
        self.assertEqual(len(rows), 1140)
        self.assertEqual(report['current']['hits'], 494)
        for model in report.values():
            self.assertEqual(model['n'], 1140)
            self.assertEqual(set(model['by_league']), {'J1', 'J2', 'J3'})
        self.assertTrue(all(r['match']['date'][:4] == '2024' for r in rows))

    def test_first_live_snapshot_only(self):
        match = dict(self.game, date='2026-12-12')
        def snap(day, n, replay=False):
            ts = f'2026-12-{day:02d}T10:00+09:00'
            return dict(cutoff=ts, generated_at=ts, availability='partial', replay=replay,
                        matches=[dict(match, match_date=match['date'], home_absences=n,
                                      home_confirmed_at=ts)])
        snapshots = [snap(10, 3), snap(9, 2), snap(8, 1, True), snap(12, 5)]
        away = dict(match, away_team_id='other')
        joined = attach_history([match, away], snapshots)
        self.assertEqual(joined[0]['home_absences'], 2)
        self.assertNotIn('away_absences', joined[0])
        self.assertEqual(joined[1], away)
        self.assertEqual(attach_history([match], snapshots[-1:]), [match])
