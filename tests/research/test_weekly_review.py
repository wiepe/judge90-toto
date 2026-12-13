import json
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'research'))
from weekly_review import SCOPE, predict, review


def row(day, number, actual='1'):
    return dict(id=f'{day}-{number}', league='J1', round_id=str(day), number=number,
                date=f'2026-11-{day:02}', published_at=f'2026-11-{day:02}T00:00:00Z',
                model={'name': 'fixed', 'version': '2.1'}, snapshot_id='0'*64,
                actual=actual, prediction='1', probabilities={'1': .44, '0': .28, '2': .28})


def report(day, rows):
    return dict(checked_at=f'2026-11-{day:02}T12:00:00Z', schema_version=1, scope=SCOPE, rows=rows)


class WeeklyReviewTests(unittest.TestCase):
    def setUp(self):
        self.train = [row(d,n,'0') for d in range(1,4) for n in range(1,14)]
        self.test = [row(4,n) for n in range(1,14)]
        self.current = report(5,self.train+self.test+[row(5,1)])

    def test_partial_round_and_late_correction_cannot_enter_replay(self):
        earlier = report(3,self.train)
        corrected = report(4,[dict(r,actual='1') for r in self.train])
        output = review(self.current,[corrected,earlier])
        self.assertEqual(output,review(self.current,[earlier]))
        self.assertEqual(output['verified_n'],53)
        self.assertEqual(output['test_n'],13)
        self.assertEqual(output['splits'][0]['train_n'],39)
        self.assertEqual(output['baseline']['hits'],13)
        self.assertEqual(output['status'],'insufficient')
        self.assertFalse(output['production_model_changed'])
        self.assertEqual(output['challengers'][0]['hits'],0)
        json.dumps(output,allow_nan=False)

    def test_missing_history_partial_or_simultaneous_snapshot_cannot_train(self):
        simultaneous = dict(report(3,self.train),checked_at=self.test[0]['published_at'])
        for archives in [[],[report(3,self.train[:-1])],[simultaneous]]:
            result = review(self.current,archives)
            self.assertEqual(result['test_n'],0)
            self.assertIsNone(result['baseline']['accuracy'])
            self.assertIsNone(result['challengers'][0]['delta_logloss'])

    def test_validation_and_empty_evaluation(self):
        for bad in [dict(self.test[0],id='different'),dict(self.test[0],number=4),
                    dict(self.test[0],snapshot_id=''),dict(self.test[0],date='2027-01-10'),
                    dict(self.test[0],probabilities={'1':float('nan'),'2':.1,'0':.3})]:
            with self.assertRaises(ValueError):
                review(report(5,[self.test[0],bad]),[])
        with self.assertRaises(ValueError):
            review(dict(self.current,scope='unverified'),[])
        self.assertEqual(review(report(5,[]),[])['weaknesses'],[])

    def test_predictions_are_normalized(self):
        p=self.test[0]['probabilities']
        for estimate in predict(p,[dict(r,p=p) for r in self.train]).values():
            self.assertAlmostEqual(sum(estimate.values()),1)
            self.assertTrue(all(0<=v<=1 for v in estimate.values()))

    def test_only_timely_paired_snapshots(self):
        from tempfile import TemporaryDirectory
        from weekly_review import paired
        with TemporaryDirectory() as t:
            root = Path(t)
            (root/'history').mkdir()
            (root/'lab-history').mkdir()
            rows = [dict(r,home='A',away='B') for r in self.test]
            current = report(5,rows)
            base = dict(dataset_id='example',sales_close_at='2026-11-04T01:00:00Z')
            (root/'history'/('predictions-'+'0'*64+'.json')).write_text(json.dumps(base))
            models={key:rows[0]['probabilities'] for key in ('production','online_goals','logistic','draw_specialist','ensemble')}
            matches=[dict(number=r['number'],home='A',away='B',match_date=r['date'],models=models) for r in rows]
            for replay,minute,n in [(True,0,0),(False,1,0),(False,0,13)]:
                snap=dict(dataset_id='example',round_id='4',matches=matches,replay=replay,
                          cutoff='2026-11-03T23:59:00Z',generated_at=f'2026-11-04T00:0{minute}:00Z')
                (root/'lab-history'/'a.json').write_text(json.dumps(snap))
                self.assertEqual(paired(current,root)['ensemble']['n'],n)
