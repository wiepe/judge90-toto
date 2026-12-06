import test from 'node:test';
import assert from 'node:assert/strict';
import {load} from 'cheerio';
import {JSDOM} from 'jsdom';
import {readFileSync,writeFileSync,mkdtempSync,mkdirSync,readdirSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {parseLotInfo} from '../scripts/lib/toto.mjs';
import {discover,operate} from '../scripts/operate.mjs';
import {outputs} from '../scripts/update.mjs';
import '../assets/data-status.js';
import {renderDashboard} from '../assets/dashboard.mjs';
import {dashboardFixture} from './helpers/dashboard-fixture.mjs';

const overseas=readFileSync('tests/fixtures/toto-lot-1678.html','utf8');
const domestic=readFileSync('tests/fixtures/toto-lot-1668.html','utf8');
const clock=()=>new Date('2026-12-06T00:00:00Z');
const options={expectedRound:'1678',now:clock(),allowUnavailableGameData:true};
const mutate=(html,fn)=>{const $=load(html);fn($);return $.html();};
function root(t){
 const r=mkdtempSync(join(tmpdir(),'judge90-no-game-data-'));t.after(()=>rmSync(r,{recursive:true,force:true}));
 mkdirSync(join(r,'data/history'),{recursive:true});
 for(const f of outputs)writeFileSync(join(r,f),JSON.stringify({matches:[],leagues:[]}));
 writeFileSync(join(r,'data/history/keep.txt'),'retained history');
 return r;
}
test('captured official 1678 reproduces main failure; discovery validates all 13 without inventing IDs',()=>{
 assert.throws(()=>parseLotInfo(overseas,{now:clock()}),/Official game ID missing/);
 const r=parseLotInfo(overseas,options);
 assert.equal(r.round_id,'1678');assert.equal(r.matches.length,13);
 assert.deepEqual(r.matches.map(m=>m.number),Array.from({length:13},(_,i)=>i+1));
 assert.equal(r.matches[0].home,'バイエルン・ミュンヘン');
 assert.equal(r.matches[12].away,'クルブ・ブルッヘ');
 assert.ok(r.matches.every(m=>m.official_game_id===null));
 assert.equal(r.data_availability.official_game_data,false);
 assert.equal(r.sales_close_at,'2026-12-08T19:00:00+09:00');
});
test('missing domestic links remain errors, even with the discovery option',()=>{
 for(const all of [false,true]){
  const html=mutate(domestic,$=>{const a=$('table.kobetsu-format3 a[onclick]');(all?a:a.first()).remove();});
  assert.throws(()=>parseLotInfo(html,{now:new Date('2026-10-26'),allowUnavailableGameData:true}),/Official game ID missing/);
 }
 const normal=parseLotInfo(domestic,{now:new Date('2026-10-26'),allowUnavailableGameData:true});
 assert.equal(normal.matches.length,13);assert.equal(normal.data_availability,undefined);
});
test('waiting classification rejects incomplete, duplicate, mixed-ID, malformed-header and invalid-date pages',()=>{
 const cases=[
  $=>$('table.kobetsu-format3 tr').last().remove(),
  $=>$('table.kobetsu-format3 tr').last().find('td').first().text('1'),
  $=>$('table.kobetsu-format3 tr').eq(2).find('td').eq(4).text('バイエルン・ミュンヘン'),
  $=>$('table.kobetsu-format3 tr').eq(1).find('td').eq(4).append('<a onclick="open(\'?gameId=123\')">data</a>'),
  $=>$('table.kobetsu-format3 th').last().text('Unknown columns'),
  $=>$('table.kobetsu-format3 tr').eq(1).find('td').eq(1).text('02/30'),
  $=>$('table.kobetsu-format3 tr').eq(1).find('td').eq(4).append('<a onclick="open(\'?gameId=x\')">data</a>'),
  $=>$('table.kobetsu-format3').after($('table.kobetsu-format3').clone()),
 ];
 for(const change of cases)assert.throws(()=>parseLotInfo(mutate(overseas,change),options));
 assert.throws(()=>parseLotInfo(overseas,{...options,expectedRound:'1679'}),/mismatch/);
 assert.throws(()=>parseLotInfo(overseas,{...options,now:new Date('2026-12-09')}),/sales period/);
});
test('discovery handles mini-toto plus overseas toto, then waits after verified close',async()=>{
 const landing='<a href="?holdCntId=1678">toto</a><a href="?holdCntId=1677">mini</a>';
 const mini='<input id="holdCntId" value="1677"><div class="kuji-set"><a id="minitotoA"></a>mini toto</div>';
 const fetcher=async url=>url.includes('holdCntId=1678')?overseas:url.includes('holdCntId=1677')?mini:landing;
 const r=await discover({fetcher,now:clock()});
 assert.equal(r.round_id,'1678');assert.equal(r.data_availability.official_game_data,false);
 assert.equal(await discover({fetcher,now:new Date('2026-12-09T00:00:00Z')}),null);
});
test('discovery preserves round identity in genuine errors instead of silently skipping corrupted pages',async()=>{
 await assert.rejects(discover({now:clock(),fetcher:async url=>url.includes('holdCntId=')?overseas.replace('colspan="3"','colspan="2"'):'<a href="?holdCntId=1678">toto</a>'}),/round 1678: Official game ID/);
});
test('unsupported data records waiting once, keeps all normal files/history and continues result reconciliation',async t=>{
 const r=root(t),before=outputs.map(f=>readFileSync(join(r,f),'utf8'));let reconciled=0,discovered=0;
 const round=parseLotInfo(overseas,options);
 const status=await operate({root:r,now:clock,refreshResults:async()=>{reconciled++;return {leagues:[]};},
  discoverRound:async()=>{discovered++;return round;},updateRun:async()=>{throw new Error('must not predict');},
  checkSupport:async()=>{throw new Error('must not query made-up IDs');},wait:async()=>{throw new Error('must not retry');}});
 assert.equal(reconciled,1);assert.equal(discovered,1);assert.equal(status.state,'idle');
 assert.equal(status.reason,'official_game_data_unavailable');assert.equal(status.target_round_id,'1678');
 assert.equal(status.unavailable_matches.length,13);assert.equal(status.previous_data_retained,true);
 outputs.forEach((f,i)=>assert.equal(readFileSync(join(r,f),'utf8'),before[i]));
 assert.equal(readFileSync(join(r,'data/history/keep.txt'),'utf8'),'retained history');
 const log=JSON.parse(readFileSync(join(r,'data/operations',readdirSync(join(r,'data/operations'))[0])));
 assert.equal(log.events.at(-1).reason,'official_game_data_unavailable');
 // Next scheduled execution selects supported data normally; no persistent skip flag.
 const restored=await operate({root:r,now:clock,refreshResults:async()=>({leagues:[]}),
  discoverRound:async()=>({round_id:'next',sales_close_at:'2026-12-12T13:50:00+09:00'}),
  updateRun:async()=>({state:'success'}),wait:async()=>{}});
 assert.equal(restored.state,'success');
});
test('result-fetch errors still fail the workflow for a round without game data',async t=>{
 const r=root(t);let calls=0;
 await assert.rejects(operate({root:r,now:clock,refreshResults:async()=>{throw new Error('HTTP 403: results.test');},
  discoverRound:async()=>{calls++;return parseLotInfo(overseas,options);},wait:async()=>{throw new Error('must not retry refusal');}}),/Result reconciliation failed/);
 assert.equal(calls,1);assert.equal(JSON.parse(readFileSync(join(r,'data/update_status.json'))).state,'error');
});
test('dashboard names unavailable current round, labels saved predictions, and blocks purchase budgets',t=>{
 const data=dashboardFixture(),dom=new JSDOM(readFileSync('index.html','utf8'));t.after(()=>dom.window.close());
 data.status={state:'idle',reason:'official_game_data_unavailable',target_round_id:'1678',message:'第1678回は公式の対戦チームデータが提供されていません。'};
 const doc=dom.window.document;
 assert.equal(renderDashboard(doc,data,new Date(data.predictions.updated_at)).current,false);
 assert.match(doc.getElementById('purchaseState').textContent,/1678.*データの提供なし/);
 assert.match(doc.getElementById('roundTitle').textContent,/1668.*保存予測/);
 assert.equal(doc.querySelectorAll('.match-card').length,13);
 for(const b of doc.querySelectorAll('[data-quick-budget]')){
  b.click();assert.equal(doc.querySelectorAll('.purchase-plan').length,0);
  assert.match(doc.getElementById('purchaseContent').textContent,/1678.*提供されていません/);
 }
});
