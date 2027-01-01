import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync,mkdtempSync,readdirSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {inspectRoundSupport,knownOverseasRound,gameInfoURL} from '../scripts/lib/round-support.mjs';
import {operate} from '../scripts/operate.mjs';
import {outputs} from '../scripts/update.mjs';

const round=JSON.parse(readFileSync('tests/fixtures/round-1688.json'));
const {pages}=JSON.parse(readFileSync('tests/fixtures/overseas-1688-pages.json'));
const now=()=>new Date('2027-01-01T13:35:00Z');
const fixtures={leagues:[]};
const fetcher=async url=>{
 const id=new URL(url).searchParams.get('gameid');
 assert.ok(Object.hasOwn(pages,id),'requests must use captured official game IDs');
 return pages[id];
};
const support=(r,f,options={})=>inspectRoundSupport(r,f,{now:now(),...options,fetcher});
function root(t){
 const r=mkdtempSync(join(tmpdir(),'j90-1688-'));t.after(()=>rmSync(r,{recursive:true,force:true}));
 mkdirSync(join(r,'data/history'),{recursive:true});
 for(const p of outputs)writeFileSync(join(r,p),JSON.stringify({matches:[],leagues:[]}));
 writeFileSync(join(r,'data/history/keep.txt'),'unchanged history');
 return r;
}

test('actual round 1688 verifies 6 German league games and identifies exactly 7 FA Cup games',async()=>{
 assert.equal(knownOverseasRound(round),true);
 const calls=[];
 const result=await inspectRoundSupport(round,fixtures,{now:now(),fetcher:async url=>{calls.push(url);return fetcher(url);}});
 assert.equal(calls.length,13);assert.equal(new Set(calls).size,13);
 assert.equal(result.supported,false);assert.equal(result.overseas,undefined);
 assert.deepEqual(result.unsupported.map(m=>m.number),[7,8,9,10,11,12,13]);
 assert.ok(result.unsupported.every(m=>m.competition==='overseas_cup'&&m.label==='FAカップ'&&!m.season));
});
test('ordered official IDs, competition, date and unique heading remain mandatory for FA Cup',async()=>{
 const original=pages['59605'];
 const bad=[
  original.replace('101_lo_s','096_lo_s'),
  original.replace('096_lo_s','101_lo_s'),
  original.replace('2027年01月09日','2027年01月10日'),
  original.replace('FA杯','未知大会'),
  original.replace('FA杯 -','英1 - 第20節'),
  original.replace('</thead>','<tr><th>FA杯</th></tr></thead>'),
  '<html>temporary outage</html>'
 ];
 for(const html of bad)await assert.rejects(inspectRoundSupport(round,fixtures,{now:now(),fetcher:async url=>url===gameInfoURL('59605')?html:fetcher(url)}),/mismatch/);
});
test('unknown foreign identity reports the unknown opponent and game instead of blaming a known home club',async()=>{
 const changed=structuredClone(round);changed.matches[4].away='未検証の対戦相手';
 assert.equal(knownOverseasRound(changed),false);
 await assert.rejects(support(changed,fixtures),e=>{
  assert.match(e.message,/Unknown team: 未検証の対戦相手.*match 5, game 59501/);
  assert.doesNotMatch(e.message,/Unknown team: ボルシア/);return true;
 });
});
test('cup identities never become unverified Premier League memberships',async()=>{
 const changed=structuredClone(round);
 await assert.rejects(inspectRoundSupport(changed,fixtures,{now:now(),fetcher:async url=>{
  const html=await fetcher(url);
  return url===gameInfoURL('59605')?html.replace('FA杯 -','英1 - 第20節'):html;
 }}),/competition or game date mismatch/);
});
test('automatic operation records healthy waiting once while preserving all normal data and history',async t=>{
 const r=root(t),before=outputs.map(p=>readFileSync(join(r,p),'utf8'));let updates=0,results=0;
 const result=await operate({root:r,now,refreshResults:async()=>{results++;return fixtures;},discoverRound:async()=>round,
  checkSupport:support,updateRun:async()=>{updates++;assert.fail('FA Cup must not trigger a prediction model');},
  wait:async()=>assert.fail('verified unsupported competition must not retry')});
 assert.equal(result.state,'idle');assert.equal(result.reason,'unsupported_competition');
 assert.equal(result.target_round_id,'1688');assert.equal(result.unsupported_matches.length,7);
 assert.match(result.message,/FAカップ.*7試合/);assert.equal(result.result_error,null);
 assert.equal(results,1);assert.equal(updates,0);
 outputs.forEach((p,i)=>assert.equal(readFileSync(join(r,p),'utf8'),before[i]));
 assert.equal(readFileSync(join(r,'data/history/keep.txt'),'utf8'),'unchanged history');
 const log=JSON.parse(readFileSync(join(r,'data/operations',readdirSync(join(r,'data/operations'))[0])));
 assert.equal(log.events.filter(e=>e.state==='attempt_error').length,0);
 assert.ok(log.events.some(e=>e.state==='results_success'));
});
test('verified unsupported games remain waiting near sales close instead of emitting deadline errors',async t=>{
 const r=root(t);
 const result=await operate({root:r,now:()=>new Date('2027-01-09T09:45:00Z'),
  refreshResults:async()=>fixtures,discoverRound:async()=>round,checkSupport:support,
  updateRun:async()=>assert.fail('must not predict'),wait:async()=>assert.fail('must not retry')});
 assert.equal(result.state,'idle');assert.match(result.message,/FAカップ/);
});
test('independent results failure remains an error even when all overseas teams and cup games are verified',async t=>{
 const r=root(t);let checks=0;
 await assert.rejects(operate({root:r,now,refreshResults:async()=>{throw Error('HTTP 403: results source');},
  discoverRound:async()=>round,checkSupport:async(...a)=>{checks++;return support(...a);},
  updateRun:async()=>assert.fail('must not predict'),wait:async()=>assert.fail('must not retry refusal')}),
 /Result reconciliation failed: HTTP 403/);
 assert.equal(checks,1);assert.equal(JSON.parse(readFileSync(join(r,'data/update_status.json'))).state,'error');
});
test('source policy refusal and malformed overseas pages cannot become healthy waiting',async t=>{
 for(const message of ['robots.txt disallows /','HTTP 403: toto']){
  const r=root(t);let calls=0;
  await assert.rejects(operate({root:r,now,refreshResults:async()=>fixtures,discoverRound:async()=>round,
   checkSupport:(r,f,o)=>inspectRoundSupport(r,f,{...o,fetcher:async()=>{calls++;throw Error(message);}}),
   wait:async()=>assert.fail('must not bypass refusal')}),new RegExp(message.replaceAll('.','\\.')));
  assert.equal(calls,1);assert.equal(JSON.parse(readFileSync(join(r,'data/update_status.json'))).state,'error');
 }
});
