import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,existsSync,rmSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {saveJSON} from '../scripts/lib/operation.mjs';
import {collectAvailability,writeAvailability} from '../scripts/availability.mjs';
const round={round_id:'123',sales_open_at:'2026-12-08T08:00:00+09:00',sales_close_at:'2026-12-12T13:50:00+09:00',
  matches:[{number:1,match_date:'2026-12-13',home:'広島',away:'鹿島',kickoff:'14:00',league:'J1'}]};
const now=()=>new Date('2026-12-11T01:00:00Z');
const news='<a href="/news/article/1/?navicode=j1">出場停止選手のお知らせ</a><a href="/news/article/2/">負傷</a><a href="https://example.org/news/article/4/">負傷</a>';
const tr=cells=>'<tr>'+cells.map(c=>'<td>'+c+'</td>').join('')+'</tr>';
const suspension='<table><thead><tr>'+['選手','チーム','前回の停止','今回の停止','出場停止試合'].map(c=>'<th>'+c+'</th>').join('')+'</tr></thead><tbody>'+
  tr(['架空 選手','広島','','J1(b)','２０２６／２７明治安田Ｊ１リーグ第１８節第１日(12/06)'])+
  tr(['','','','','２０２６／２７明治安田Ｊ１リーグ第１９節第２日(12/13)']).repeat(2)+
  tr(['別人','鹿島','','J2(f)','２０２６／２７明治安田Ｊ２リーグ第１９節第２日(12/13)'])+'</tbody></table>';
function fetchNews(injury='全治まで約8か月の見込みです。',published='2026/12/7 (月) 18:00'){
  return async url=>{
    if(url.endsWith('/news/'))return news;
    const ban=url.endsWith('/1/');
    return '<link rel="canonical" href="'+url+'"><div class="p-news-details__content"><h1>'+
      (ban?'出場停止選手のお知らせ':'DF仮名の負傷を発表【鹿島】')+'</h1><p>'+published+'</p>'+
      (ban?suspension:'<p>'+injury+'</p>')+'</div>';
  };
}
test('verified suspension is fixture specific, deduplicated, and distinct from an injury report',async()=>{
  const data=await collectAvailability(round,{now,fetcher:fetchNews()});
  assert.equal(data.state,'ok');
  assert.equal(data.sources.length,5);
  const m=data.matches[0];
  assert.equal(m.home_absences,1);
  assert.equal(m.home_confirmed_at,now().toISOString());
  assert.equal(m.away_absences,null);
  assert.deepEqual(m.away_reports,[{type:'injury',player:'仮名',confirmed:false,published_at:'2026-12-07T09:00:00.000Z',source_url:'https://www.jleague.jp/news/article/2/'}]);
});
test('injury count requires a definite matching player/date/opponent absence statement',async()=>{
  const good='仮名は12月13日に行われる広島戦を欠場します。';
  for(const text of [good,good.replace('13','14'),good.replace('広島','甲府'),good.replace('欠場します','欠場する見込みです'),good.replace('仮名','別人')]){
    const data=await collectAvailability(round,{now,fetcher:fetchNews(text)});
    assert.equal(data.matches[0].away_absences,text===good?1:null);
  }
});
test('future reports, closed forecasts and access refusal do not imply zero absences',async()=>{
  const future=await collectAvailability(round,{now,fetcher:fetchNews('','2026/12/12 (土) 18:00')});
  assert.equal(future.matches[0].home_absences,null);
  let calls=0;
  const fetcher=async()=>{calls++;throw Error('HTTP 403: www.jleague.jp');};
  const blocked=await collectAvailability(round,{now,fetcher});
  assert.equal(calls,1);
  assert.equal(blocked.state,'unavailable');
  assert.equal(blocked.matches[0].home_absences,null);
  const root=mkdtempSync(join(tmpdir(),'j90-availability-'));
  try{
    saveJSON(join(root,'data/toto_matches.json'),round);
    const closed=await writeAvailability(root,{now:()=>new Date(round.sales_close_at),fetcher});
    assert.equal(closed.state,'closed');assert.equal(calls,1);
    assert.equal(existsSync(join(root,'data/availability-history')),false);
    await writeAvailability(root,{now,fetcher:fetchNews()});
    assert.equal(readdirSync(join(root,'data/availability-history')).length,1);
  }finally{rmSync(root,{recursive:true,force:true});}
});

test('overseas predictions never request domestic injury reports',async()=>{
 let calls=0;
 const result=await collectAvailability({...round,source:'official_toto_overseas'},{now,fetcher:async()=>{calls++;return '';}});
 assert.equal(result.state,'not_applicable');
 assert.equal(calls,0);
});
