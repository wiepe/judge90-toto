import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'research'))
from online_goals import report, walk


class OnlineGoalsTests(unittest.TestCase):
    def test_date_batch_and_future_results(self):
        game = dict(date='2024-01-01', season=2024, league='J1', home_team_id='A',
                    away_team_id='B', home_goals=2, away_goals=0, id='a')
        games = [game, dict(game, id='b'), dict(game, date='2024-01-02', id='c')]
        initial = walk(games)
        changed = walk([dict(game, home_goals=0)] + games[1:])
        for name, rows in initial.items():
            self.assertEqual(rows[1]['p'], changed[name][1]['p'])
            self.assertNotEqual(rows[2]['p'], changed[name][2]['p'])
            self.assertAlmostEqual(sum(rows[2]['p'].values()), 1)

    def test_exposed_and_prospective_periods_rejected(self):
        for year in (2025, 2026, 2027):
            with self.assertRaises(ValueError):
                walk([dict(date=f'{year}-02-01')])

    def test_archive_reproducible(self):
        summary = report()['comparison']
        for model in summary.values():
            self.assertEqual(model['overall']['n'], 1140)
        self.assertEqual(summary['current']['overall']['hits'], 494)
        self.assertEqual(summary['online_goals']['overall']['hits'], 517)
