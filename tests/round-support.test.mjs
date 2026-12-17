import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync,writeFileSync,mkdirSync,mkdtempSync,readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { inspectRoundSupport,verifyCupGame,gameInfoURL } from '../scripts/lib/round-support.mjs';
import { operate } from '../scripts/operate.mjs';
const round=JSON.parse(readFileSync('tests/fixtures/round-1672.json'));
const fixtures=JSON.parse(readFileSync('tests/fixtures/jleague-1672.json'));
const now=()=>new Date('2026-11-07T13:10:20Z');
const cup=url=>readFileSync('tests/fixtures/cup-'+new URL(url).searchParams.get('gameid')+'.html','utf8');
const inspector=(r,f)=>inspectRoundSupport(r,f,{fetcher:async url=>cup(url)});

test('1672 is four verified cup games plus nine supported league games, not a broken alias',async()=>{
 const calls=[];const s=await inspectRoundSupport(round,fixtures,{fetcher:async url=>{calls.push(url);return cup(url)}});
 assert.equal(s.supported,false);assert.deepEqual(s.unsupported.map(m=>m.number),[1,2,3,4]);assert.equal(calls.length,4);
 assert.equal(s.unsupported[0].competition,'league_cup');assert.equal(s.unsupported[0].official_game_id,'58604');
});
test('wrong date, teams, ambiguous headings, malformed pages and league labels cannot become unsupported',()=>{
 const html=cup(gameInfoURL('58604')),m=round.matches[0];
 for(const bad of [html.replace('2026年11月15日','2026年11月16日'),html.replace('町田勝ち','柏勝ち'),html.replace('神戸勝ち','鹿島勝ち'),html.replace('リーグカップ戦','Ｊ１'),html.replace('</thead>','<tr><th>リーグカップ戦</th></tr></thead>'),'<html>unavailable</html>'])assert.throws(()=>verifyCupGame(bad,m));
 assert.throws(()=>gameInfoURL('58604&other=x'),/Invalid/);
});
test('supported rounds require no extra remote request; unknown teams and duplicate fixtures still fail',async()=>{
 const regular=JSON.parse(readFileSync('tests/fixtures/jleague-1668.json'));
 const {parseLotInfo}=await import('../scripts/lib/toto.mjs');const r=parseLotInfo(readFileSync('tests/fixtures/toto-lot-1668.html','utf8'),{allowClosed:true});
 assert.equal((await inspectRoundSupport(r,regular,{fetcher:async()=>{throw Error('must not fetch')}})).supported,true);
 const unknown=structuredClone(round);unknown.matches[0].home='未登録クラブ';await assert.rejects(inspectRoundSupport(unknown,fixtures),/Unknown team/);
 const duplicate=structuredClone(regular);duplicate.leagues[0].matches.push(duplicate.leagues[0].matches[0]);await assert.rejects(inspectRoundSupport(r,duplicate),/exactly once/);
});
function root(){const p=mkdtempSync(join(tmpdir(),'j90-cup-'));mkdirSync(join(p,'data'));writeFileSync(join(p,'predictions.json'),JSON.stringify({round_id:'1670',matches:[]}));writeFileSync(join(p,'recommendation.json'),'saved-purchase-candidates');return p;}
test('confirmed unsupported round exits once, retains forecast/purchases and continues result evaluation',async()=>{
 const r=root();let checks=0,results=0;const before=readFileSync(join(r,'predictions.json'),'utf8');
 const status=await operate({root:r,now,refreshResults:async()=>{results++;return fixtures},discoverRound:async()=>round,checkSupport:async(...args)=>{checks++;return inspector(...args)},updateRun:async()=>{throw Error('must not predict cup')},wait:async()=>{throw Error('must not retry unsupported')}});
 assert.equal(status.state,'idle');assert.equal(status.reason,'unsupported_competition');assert.equal(status.target_round_id,'1672');assert.equal(status.unsupported_matches.length,4);
 assert.equal(checks,1);assert.equal(results,1);assert.equal(readFileSync(join(r,'predictions.json'),'utf8'),before);assert.equal(readFileSync(join(r,'recommendation.json'),'utf8'),'saved-purchase-candidates');
 assert.equal(JSON.parse(readFileSync(join(r,'data/evaluation.json'))).overall.n,0);
 const log=JSON.parse(readFileSync(join(r,'data/operations',readdirSync(join(r,'data/operations'))[0])));assert.ok(log.events.some(e=>e.state==='results_success'));assert.equal(log.events.filter(e=>e.state==='attempt_error').length,0);
 // A subsequent supported round automatically resumes the existing updater.
 let updated=0;await operate({root:r,now,refreshResults:async()=>fixtures,discoverRound:async()=>({...round,round_id:'next'}),checkSupport:async()=>({supported:true,unsupported:[]}),updateRun:async()=>{updated++;return {state:'success'}}});assert.equal(updated,1);
});
test('policy refusal fails without outer retry; transient failures retry; neither is downgraded to idle',async()=>{
 for(const message of ['robots.txt disallows /','HTTP 403: source','temporary timeout']){
  const r=root();let calls=0;
  await assert.rejects(operate({root:r,now,refreshResults:async()=>fixtures,discoverRound:async()=>round,checkSupport:async()=>{calls++;throw Error(message)},wait:async()=>{}}));
  assert.equal(calls,message==='temporary timeout'?3:1);assert.equal(JSON.parse(readFileSync(join(r,'data/update_status.json'))).state,'error');
 }
});
test('result-source failure never uses stale league data to claim a supported waiting state',async()=>{
 const r=root();let checks=0;
 await assert.rejects(operate({root:r,now,refreshResults:async()=>{throw Error('robots.txt disallows /')},discoverRound:async()=>round,checkSupport:async()=>{checks++;return {supported:false}},updateRun:async()=>{throw Error('fixtures unavailable')},wait:async()=>{}}));
 assert.equal(checks,0);assert.equal(JSON.parse(readFileSync(join(r,'data/update_status.json'))).state,'error');
});

const overseas = [
  ['58785',19,'ﾚｳﾞｧｰ','ﾌﾗﾝｸﾌﾙ','058','054'],
  ['58787',19,'ﾏｲﾝﾂ','ｹﾙﾝ','049','152'],
  ['58790',20,'ﾌﾗｲﾌﾞﾙ','ｼｭﾂｯﾄ','050','051'],
  ['58791',21,'ｳﾆｵﾝ','ﾎｯﾌｪﾝ','274','062'],
  ['58792',21,'ｼｬﾙｹ','ﾒﾝﾍﾝ','056','064'],
  ['58786',19,'ｱｳｸﾞｽ','ﾊﾟｰﾀﾞｰ','048','153'],
  ['58788',19,'ｴﾙﾌｪｱ','ﾊﾝﾌﾞﾙｶ','488','060'],
  ['58789',20,'ﾗｲﾌﾟﾂｨ','ﾄﾞﾙﾄ','206','063'],
  ['58734',20,'ﾌﾞﾗｲﾄﾝ','ｲﾌﾟｽ','098','086'],
  ['58731',20,'ﾏﾝC','ﾊﾙｼﾃｨ','082','080'],
  ['58733',20,'ﾘｳﾞｧﾌﾟ','ﾄﾃﾅﾑ','084','077'],
  ['58730',20,'ﾘｰｽﾞ','ﾌﾗﾑ','105','081'],
  ['58729',20,'ﾎﾞﾝﾏｳｽ','ｺｳﾞｪﾝﾄ','085','302']
];
const round1682 = {
  round_id:'1682', sales_close_at:'2026-12-19T19:00:00+09:00',
  matches:overseas.map(([official_game_id,day,home,away],i) => ({
    number:i+1, match_date:'2026-12-'+day, home, away, official_game_id
  }))
};
function gamePage(url) {
  const index = overseas.findIndex(row => gameInfoURL(row[0]) === url);
  const [,day,,,home,away] = overseas[index];
  const label = index < 8 ? '独1 - 第14節' : '英1 - 第16節';
  const logo = id => '<th><img src="https://store.toto-dream.com/img_system/taisen_team_data/'+id+'_lo_s.gif"></th>';
  return '<div id="contents"><table class="type1"><thead><tr><th>'+label+' 2026年12月'+day+'日 (土) 23:30 開始予定</th></tr></thead><tbody><tr>'+logo(home)+'<th>vs</th>'+logo(away)+'</tr></tbody></table></div>';
}
test('1682 remains stopped with both overseas leagues identified and historical data retained', async()=>{
  const r=root();
  const status=await operate({root:r,now:()=>new Date('2026-12-12T15:00:00Z'),
    refreshResults:async()=>fixtures, discoverRound:async()=>round1682,
    checkSupport:(r,f)=>inspectRoundSupport(r,f,{fetcher:gamePage}),
    updateRun:async()=>assert.fail('unexpected prediction'), wait:async()=>assert.fail('unexpected retry')});
  assert.equal(status.reason,'unsupported_competition');
  assert.equal(status.unsupported_matches.length,13);
  assert.match(status.message,/ドイツ1部・イングランド1部/);
  assert.equal(JSON.parse(readFileSync(join(r,'predictions.json'))).round_id,'1670');
  assert.equal(readFileSync(join(r,'recommendation.json'),'utf8'),'saved-purchase-candidates');
});
test('overseas verification requires the right ordered teams, date and competition', async()=>{
  for (const [a,b] of [['058','054'],['独1','英1'],['独1','Ｊ１'],['19日','18日'],['<th>','<th></th><th>']]) {
    await assert.rejects(inspectRoundSupport(round1682,fixtures,{fetcher:url=>gamePage(url).replace(a,b)}),/mismatch/);
  }
  const mixed=structuredClone(round1682);
  mixed.matches[0].away='町田';
  await assert.rejects(inspectRoundSupport(mixed,fixtures,{fetcher:gamePage}),/Unknown team/);
  await assert.rejects(inspectRoundSupport(round1682,fixtures,{fetcher:async()=>{throw Error('HTTP 403')}}),/HTTP 403/);
});

const seasonPage=url=>gamePage(url).replace('</tbody>',`
 <tr><th>2026-2027年成績</th></tr>
 <tr><td>2位9勝1分3敗(勝点28)32得点19失点</td><td>成績</td><td>6位5勝5分3敗(勝点20)22得点25失点</td></tr>
 <tr><td>データ最終更新日：2026/12/15</td></tr></tbody>`);
const overseasClock=()=>new Date('2026-12-17T02:00:00Z');
test('automatic collection builds all missing overseas outputs with one request per match',async()=>{
 const path=mkdtempSync(join(tmpdir(),'j90-new-'));
 mkdirSync(join(path,'data'));
 const round={...round1682,product:'toto',product_id:'01',sales_open_at:'2026-12-12T08:00:00+09:00'};
 const calls=[];
 const status=await operate({root:path,now:overseasClock,attempts:1,
   discoverRound:async()=>round,refreshResults:async()=>fixtures,
   checkSupport:(r,f,options)=>inspectRoundSupport(r,f,{...options,fetcher:url=>{calls.push(url);return seasonPage(url);}})});
 assert.equal(status.state,'success');
 assert.equal(calls.length,13);
 assert.equal(new Set(calls).size,13);
 const get=file=>JSON.parse(readFileSync(join(path,file)));
 assert.equal(get('data/team_metrics.json').teams.length,26);
 assert.equal(get('recommendation.json').dataset_id,status.dataset_id);
 for(const m of get('predictions.json').matches){
   assert.ok(m.probabilities['1']>m.probabilities['2']);
   assert.ok(Math.abs(Object.values(m.probabilities).reduce((a,b)=>a+b)-1)<1e-10);
 }
});
test('partial, inconsistent, stale or future season data never triggers the overseas model',async()=>{
 for(const [from,to] of [['成績','欠損'],['勝点28','勝点27'],['12/15','12/18'],['12/15','11/01'],['2026-2027','2025-2026'],['23:30','99:99']]){
  const result=await inspectRoundSupport(round1682,fixtures,{now:overseasClock(),
    fetcher:url=>url.endsWith('58785')?seasonPage(url).replace(from,to):seasonPage(url)});
  assert.equal(result.supported,false);
  assert.equal(result.overseas,undefined);
 }
});
