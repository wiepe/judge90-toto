"""Generate comparison-only projections. No production inputs are modified."""
import json
import re
from datetime import datetime, timezone, timedelta
from pathlib import Path
from evaluate import load_matches
from match_models import forecast, historical, summary, attach_history

JST = timezone(timedelta(hours=9))
def read(path):
    return json.loads(Path(path).read_text())

def write(path, value):
    dest = Path(path)
    dest.parent.mkdir(exist_ok=True, parents=True)
    tmp = dest.with_suffix('.tmp')
    tmp.write_text(json.dumps(value, ensure_ascii=False, allow_nan=False, indent=2)+'\n')
    tmp.replace(dest)

def instant(value):
    dt = datetime.fromisoformat(value.replace('Z','+00:00'))
    if not dt.tzinfo:
        raise ValueError('Timestamp requires timezone')
    return dt.astimezone(JST)

def season_games(data):
    for league in data['leagues']:
        for m in league['matches']:
            goals = re.fullmatch(r'(\d+)-(\d+)', m.get('score') or '')
            if not goals:
                continue
            key = '|'.join([league['league'], m['date'], m['home_team_id'], m['away_team_id']])
            yield dict(m, id=key, league=league['league'], season=int(str(m['season'])[:4]),
                       home_goals=int(goals[1]), away_goals=int(goals[2]))

def attach(m, report, cutoff):
    out = dict(m)
    for side in ('home','away'):
        out[side+'_reports'] = []
        out[side+'_absences'] = out[side+'_confirmed_at'] = None
    if not report or report['state'] not in ('partial','ok') or instant(report['fetched_at']) > cutoff:
        return out
    rows = [r for r in report['matches'] if all(r[k]==m[k] for k in ('number','home','away','match_date'))]
    if len(rows)!=1:
        return out
    row = rows[0]
    for side in ('home','away'):
        items = row[side+'_reports']
        out[side+'_reports'] = items
        count = row[side+'_absences']
        if count and instant(row[side+'_confirmed_at']) <= cutoff:
            out[side+'_absences'] = count
            out[side+'_confirmed_at'] = row[side+'_confirmed_at']
    return out

def generate():
    pred = read('predictions.json')
    if any(m['league'] in ('独1', '英1') for m in pred['matches']):
        print('Overseas round: skipping J.League comparisons')
        return
    status = read('data/update_status.json')
    now = datetime.now(JST)
    first = min(instant(pred['sales_close_at']), *(instant(m['match_date']+'T'+m['kickoff']+':00+09:00') for m in pred['matches']))
    live = (status['state']=='success' and status.get('dataset_id')==pred['dataset_id']
            and instant(pred['sales_open_at'])<=now<first and timedelta(0)<=now-instant(pred['updated_at'])<timedelta(hours=6))
    cutoff = now if live else instant(pred['updated_at'])
    if cutoff >= first:
        raise ValueError('Late snapshot')
    history,_ = load_matches()
    history.extend(season_games(read('data/jleague_matches.json')))
    history = attach_history(history, (read(p) for p in sorted(Path("data/lab-history").glob("*.json"))))
    history = sorted((m for m in history if m['date']<cutoff.date().isoformat()), key=lambda m:(m['date'],m['league'],m['id']))
    availability = read('data/availability.json') if live and Path('data/availability.json').exists() else None
    if availability and availability.get('round_id')!=pred['round_id']:
        availability = None
    fixtures = [attach(m,availability,cutoff) for m in pred['matches']]
    results = forecast(history, fixtures, cutoff.isoformat())
    records = []
    for m,r in zip(fixtures,results,strict=True):
        record = {k:m[k] for k in ('number','home','away','league','match_date','home_reports','away_reports','home_team_id','away_team_id','home_absences','away_absences','home_confirmed_at','away_confirmed_at')}
        record.update(r)
        record['models'] = {**r['models'],'production':m['probabilities']}
        records.append(record)
    development = summary(historical([m for m in history if m['date']<'2025-01-01']))
    finished = datetime.now(JST)
    if live and finished>=first:
        raise ValueError('Missed cutoff')
    output = dict(round_id=pred['round_id'],dataset_id=pred['dataset_id'],cutoff=cutoff.isoformat(),
                  generated_at=finished.isoformat(),replay=not live,availability=availability['state'] if availability else 'unavailable',
                  matches=records,development=development)
    write('data/lab.json',output)
    if live:
        write('data/lab-history/'+now.strftime('%Y%m%d%H%M%S')+'.json',output)

if __name__=='__main__':
    generate()
