"""Exploratory replay, isolated from prospective registration and production.

Run from repo root: python3 research/weekly_review.py > data/weekly_review.json
Use only evaluatePublished's verified rows. Historical training data come from
the last actual evaluation archive before each publication, never from current
corrected scores. Never choose or promote a winner from these repeated looks.
"""
from datetime import date, datetime, timedelta, timezone
from collections import defaultdict
from pathlib import Path
import json
import math
import re

JST = timezone(timedelta(hours=9))
LABELS = ('1', '0', '2')
SCOPE = 'Verified Pages delivery before sales close and kickoff; unique fixtures, latest eligible round snapshot'
MODELS = {'bias': '結果別の偏り補正', 'local': '似た予測の実績を加味'}
WARMUP = 3


def instant(value):
    dt = datetime.fromisoformat(value.replace('Z', '+00:00'))
    if dt.tzinfo is None:
        raise ValueError('Timezone required')
    return dt.astimezone(JST)


def normalize(p):
    total = sum(p.values())
    return {k: v / total for k, v in p.items()}


def verified(report):
    if report['schema_version'] != 1 or report['scope'] != SCOPE:
        raise ValueError('Expected verified public evaluation')
    checked = instant(report['checked_at'])
    seen, slots, rows = set(), set(), []
    for row in report['rows']:
        slot = (str(row['round_id']), row['number'])
        day, published = date.fromisoformat(row['date']), instant(row['published_at'])
        probs = {k: row['probabilities'][k] for k in LABELS}
        if (not row['id'] or row['id'] in seen or slot in slots or
                not re.fullmatch('[0-9a-f]{64}', row['snapshot_id']) or
                not slot[0].isdigit() or type(slot[1]) is not int or not 1 <= slot[1] <= 13 or
                not published.date() <= day <= checked.date() or published >= checked or
                row['prediction'] not in LABELS or row['actual'] not in LABELS or
                not all(type(v) in (int, float) and 0 <= v <= 1 for v in probs.values()) or
                abs(sum(probs.values()) - 1) > .002):
            raise ValueError('Invalid or duplicate public evaluation row')
        seen.add(row['id'])
        slots.add(slot)
        rows.append(dict(row, round_id=slot[0], p=normalize(probs), published=published))
    return rows


def complete(rows):
    groups = defaultdict(list)
    for row in rows:
        groups[row['round_id']].append(row)
    return [group for group in groups.values() if len(group) == 13 and
            len({(r['snapshot_id'], r['published']) for r in group}) == 1]


def model(row):
    metadata = row.get('model') or {}
    return metadata.get('name'), metadata.get('version')


def folds(rows, archives):
    history = sorted(archives, key=lambda a: instant(a['checked_at']))
    for group in sorted(complete(rows), key=lambda g: g[0]['published']):
        target = group[0]
        prior = [a for a in history if instant(a['checked_at']) < target['published']]
        if not prior or not all(model(target)):
            continue
        ids = {r['id'] for r in group}
        train = [g for g in complete(verified(prior[-1]))
                 if all(r['id'] not in ids and r['round_id'] != target['round_id']
                        and r['date'] < target['published'].date().isoformat()
                        and model(r) == model(target) for r in g)]
        if len(train) >= WARMUP:
            yield [r for g in train for r in g], group, prior[-1]['checked_at']


def predict(p, train):
    # Pseudocounts pull both challengers towards the published probabilities.
    bias = {k: p[k] * (20 + sum(r['actual'] == k for r in train)) /
            (20 + sum(r['p'][k] for r in train)) for k in LABELS}
    local = {k: 40 * p[k] for k in LABELS}
    for r in train:
        distance = sum((p[k] - r['p'][k]) ** 2 for k in LABELS)
        local[r['actual']] += math.exp(-distance / .02)
    return {'bias': normalize(bias), 'local': normalize(local)}


def metrics(samples):
    n = len(samples)
    hits = sum(pick == actual for p, pick, actual in samples)
    loss = sum(-math.log(max(1e-15, p[a])) for p, _, a in samples)
    brier = sum(sum((p[k] - (a == k)) ** 2 for k in LABELS) for p, _, a in samples)
    return dict(hits=hits, accuracy=hits/n if n else None, logloss=loss/n if n else None,
                brier=brier/n if n else None)


def weaknesses(rows):
    # Compare forecasts on pre-game strata only. Actual outcomes describe misses.
    groups = []
    for league in sorted({r['league'] for r in rows}):
        groups.append((league, [r for r in rows if r['league'] == league]))
    for k, name in zip(LABELS, ('ホーム勝ち', '引き分け', 'アウェイ勝ち')):
        groups.append((name+'を本命', [r for r in rows if r['prediction'] == k]))
    groups.append(('上位差5ポイント以内', [r for r in rows if
                   max(r['p'].values()) - sorted(r['p'].values())[1] <= .05 + 1e-12]))
    result = []
    for name, group in groups:
        n = len(group)
        misses = [r for r in group if r['prediction'] != r['actual']]
        if n < 10 or not misses:
            continue
        counts = [sum(r['actual'] == k for r in misses) for k in LABELS]
        note = f'外れの内訳はホーム勝ち{counts[0]}、引き分け{counts[1]}、アウェイ勝ち{counts[2]}。'
        result.append(dict(label=name, n=n, hits=n-len(misses), misses=len(misses),
                           accuracy=(n-len(misses))/n,
                           mean_probability=sum(r['p'][r['prediction']] for r in group)/n,
                           note=note))
    return sorted(result, key=lambda x: x['accuracy'])


def paired(current, data):
    """Only live lab batches generated by confirmed Pages delivery, never replays."""
    keys = ('production','online_goals','logistic','draw_specialist','ensemble')
    index = {}
    for path in sorted((data/'lab-history').glob('*.json')):
        snap = json.loads(path.read_text())
        if snap['replay'] is False and instant(snap['cutoff']) <= instant(snap['generated_at']):
            index.setdefault(snap['dataset_id'], snap)
    samples = {key: [] for key in keys}
    for group in complete(verified(current)):
        first = group[0]
        path = data/'history'/('predictions-'+first['snapshot_id']+'.json')
        if not path.exists():
            continue
        base = json.loads(path.read_text())
        snap = index.get(base['dataset_id'])
        if (not snap or str(snap['round_id']) != first['round_id']
                or instant(snap['generated_at']) > first['published']
                or instant(snap['generated_at']) >= instant(base['sales_close_at'])):
            continue
        by_number = {m['number']:m for m in snap['matches']}
        for r in group:
            m = by_number[r['number']]
            if (m['home'],m['away'],m['match_date'],m['models']['production']) != (
                    r['home'],r['away'],r['date'],r['probabilities']):
                raise ValueError('Unpaired lab snapshot')
            for key in keys:
                p = normalize(m['models'][key])
                pick = r['prediction'] if key=='production' else max(LABELS,key=p.get)
                samples[key].append((p,pick,r['actual']))
    return {k:dict(metrics(v), n=len(v), draw_hits=sum(a==pick=='0' for _,pick,a in v))
            for k,v in samples.items()}


def review(current, archives):
    rows = verified(current)
    samples = {key: [] for key in ['baseline', *MODELS]}
    wins = dict.fromkeys(MODELS, 0)
    splits = []
    for train, group, cutoff in folds(rows, archives):
        splits.append(dict(round_id=group[0]['round_id'], train_n=len(train), archive_at=cutoff))
        for r in group:
            samples['baseline'].append((r['p'], r['prediction'], r['actual']))
            for key, p in predict(r['p'], train).items():
                samples[key].append((p, max(LABELS, key=p.get), r['actual']))
        ref = metrics(samples['baseline'][-13:])['logloss']
        for key in MODELS:
            wins[key] += metrics(samples[key][-13:])['logloss'] < ref - 1e-12
    base = metrics(samples['baseline'])
    candidates = []
    for key, label in MODELS.items():
        score = metrics(samples[key])
        delta = {'delta_'+k: score[k]-base[k] if splits else None
                 for k in ('hits', 'logloss', 'brier')}
        candidates.append(dict(id=key, label=label, **score, **delta, round_wins=wins[key]))
    draws = [r for r in rows if r['actual'] == '0']
    missed = sum(r['prediction'] != '0' for r in draws)
    summary = f'実際の引き分け{len(draws)}試合のうち、本命で拾えなかったのは{missed}試合。' if draws else ''
    summary += '各回の公開前に記録された完了3回以上で補正し、次の完了回で比較。' if splits else '比較用の完了回が不足しています。'
    summary += '探索用の集計で、本番モデルは変更しません。'
    return dict(schema_version=1, checked_at=current['checked_at'],
                latest_round_id=max(rows, key=lambda r:r['published'])['round_id'] if rows else None,
                verified_n=len(rows), weaknesses=weaknesses(rows), test_rounds=len(splits),
                test_n=len(samples['baseline']), baseline=base, challengers=candidates,
                splits=splits, status='insufficient' if len(splits)<10 else 'exploratory',
                summary=summary, production_model_changed=False)


if __name__ == '__main__':
    data = Path(__file__).resolve().parents[1] / 'data'
    report = review(json.loads((data/'evaluation.json').read_text(encoding='utf8')),
                    [json.loads(f.read_text(encoding='utf8')) for f in sorted((data/'evaluation-history').glob('*.json'))])
    report["paired"] = paired(json.loads((data/"evaluation.json").read_text()), data)
    print(json.dumps(report, ensure_ascii=False, allow_nan=False, indent=2))
