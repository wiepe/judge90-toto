import { roundMetadata, sourceDigest } from './integrity.mjs';

// Called only after the official date, competition and ordered logos match.
export function seasonData($, table, title, match, home, away, now) {
  const kickoff = / (\d{2}:\d{2}) 開始予定/.exec(title)?.[1];
  const start = Date.parse(match.match_date+'T'+kickoff+':00+09:00');
  const text = table.text().replace(/\s+/g,'').normalize('NFKC');
  const stamp = /データ最終更新日:(\d{4}\/\d{2}\/\d{2})/.exec(text)?.[1]?.replaceAll('/','-');
  const updated = Date.parse(stamp+'T00:00:00+09:00');
  const year = Number(match.match_date.slice(0,4)) - (Number(match.match_date.slice(5,7))<7 ? 1 : 0);
  if (!(start>now && updated<=now && now-updated<10*86400000 && stamp<match.match_date)
      || !text.includes(year+'-'+(year+1)+'年成績')) return null;
  const rows = table.children('tbody').children('tr').toArray().map(row=>
    $(row).children().toArray().map(c=>$(c).text().normalize('NFKC').replace(/\s+/g,'')));
  const stats = rows.filter(row=>row.length===3 && row[1]==='成績');
  if (stats.length!==1) return null;
  const league=home.competition;
  function parse(cell, team, id) {
    const values=/^(\d+)位(\d+)勝(\d+)分(\d+)敗\(勝点(\d+)\)(\d+)得点(\d+)失点$/.exec(cell);
    if (!values) return null;
    const [rank,wins,draws,losses,points,goals_for,goals_against]=values.slice(1).map(Number);
    const played=wins+draws+losses;
    if (played<1 || played>38 || rank<1 || rank>20 || points!==3*wins+draws ||
        goals_for>played*15 || goals_against>played*15) return null;
    return {team,team_id:'toto-'+id,league,played,wins,draws,losses,points,goals_for,goals_against,as_of:stamp};
  }
  const teams=[parse(stats[0][0],match.home,home.id),parse(stats[0][2],match.away,away.id)];
  if (teams.includes(null)) return null;
  return {kickoff,league,teams};
}

// Independent Poisson scores with six prior matches at 1.4 goals per team.
// Shrink sparse early-season observations; no unverified venue or form inputs.
function scoreDistribution(attack,defense) {
  const rate=(goals,n)=>(goals+6*1.4)/(n+6);
  const mean=Math.sqrt(rate(attack.goals_for,attack.played)*rate(defense.goals_against,defense.played));
  const p=[Math.exp(-mean)];
  for(let k=1;k<=60;k++) p.push(p[k-1]*mean/k);
  return p;
}
export function forecastGoals(home,away) {
  const h=scoreDistribution(home,away), a=scoreDistribution(away,home);
  const p={'1':0,'0':0,'2':0};
  for(let i=0;i<h.length;i++)for(let j=0;j<a.length;j++)p[i>j?'1':i<j?'2':'0']+=h[i]*a[j];
  return p;
}

export function overseasFiles(source, records, now) {
  const fetched_at=now.toISOString();
  const matches=source.matches.map((m,i)=>{
    const {season,source_url,official_game_id}=records[i];
    if (m.official_game_id!==official_game_id || m.home!==season.teams[0].team || m.away!==season.teams[1].team ||
        m.match_date!==records[i].match_date || Date.parse(m.match_date+'T'+season.kickoff+':00+09:00')<Date.parse(source.sales_close_at))
      throw Error('Overseas round mismatch');
    return {...m,source_url,league:season.league,kickoff:season.kickoff,
      home_team_id:season.teams[0].team_id,away_team_id:season.teams[1].team_id,season:season.teams};
  });
  const round={...source,source:'official_toto_overseas',fetched_at,matches};
  const model={name:'海外リーグ得失点モデル（検証中）',version:'1.0',data_usage:{
    season_results:true,recent_form:false,venue_results:false,h2h:false,weather:false,injuries:false,lineups:false}};
  const predictions={...roundMetadata(round),source_fetched_at:fetched_at,source_digest:sourceDigest(round),updated_at:fetched_at,model,
    matches:matches.map(({season,...m})=>{
      const probabilities=forecastGoals(...season);
      const [prediction,top]=Object.entries(probabilities).sort((a,b)=>b[1]-a[1])[0];
      return {...m,probabilities,prediction,confidence:Math.round(top*100),
        uncertainty:{level:'HIGH',reasons:['公式totoの今季得失点から試算（'+season[0].as_of+'更新）。海外モデルの精度は未検証']},
        signals:{h2h:{available:false,effect:0}}};
    })};
  const unavailable=matches.map(({number,home,away})=>({number,home,away,available:false,reason:'overseas_model_unused'}));
  return {'data/toto_matches.json':round,'predictions.json':predictions,
    'data/team_metrics.json':{generated_at:fetched_at,teams:matches.flatMap(m=>m.season)},
    'data/weather.json':{available:false,matches:unavailable},'data/h2h.json':{matches:unavailable}};
}
