import '../assets/data-status.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import {renderDashboard} from '../assets/dashboard.mjs';
import {dashboardFixture} from './helpers/dashboard-fixture.mjs';
const page=()=>new JSDOM(readFileSync('index.html','utf8')).window.document;
test('NFKC search, margin ordering and direct match access work together',()=>{
 const data=dashboardFixture(),d=page();
 const m=data.predictions.matches[4];
 m.probabilities={'1':.36,'0':.35,'2':.29};
 m.home='ＦＣ東京';
 renderDashboard(d,data);
 const order=d.querySelector('#order'),query=d.querySelector('#query');
 order.value='close';order.onchange();
 assert.equal(d.querySelector('.match-card').dataset.number,'5');
 query.value='fc東京';query.oninput();
 assert.equal(d.querySelectorAll('.match-card:not([hidden])').length,1);
 d.querySelector('#quickPicks button').click();
 assert.equal(query.value,'');
 assert.equal(d.querySelector('details[open]').parentElement.dataset.number,'1');
});
test('unsupported fixture links use only numeric official IDs and clear on error',()=>{
 const data=dashboardFixture(),d=page();
 data.status={state:'idle',target_round_id:'1682',reason:'unsupported_competition',unsupported_matches:[
  {home:'A',away:'B',official_game_id:'58123'}, {home:'C',away:'D',official_game_id:'javascript:bad'}]};
 renderDashboard(d,data);
 assert.equal(d.querySelectorAll('#official a[href]').length,1);
 assert.equal(d.querySelector('.quick-budget').hidden,true);
 assert.equal(d.querySelectorAll('.purchase-plan').length,0);
 renderDashboard(d,{...data,status:{state:'error'}});
 assert.equal(d.querySelector('#official').hidden,true);
});
