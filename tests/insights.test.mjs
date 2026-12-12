import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {renderPerformance} from '../assets/performance.mjs';

function fixture(t) {
  const dom = new JSDOM('<main></main>');
  t.after(()=>dom.window.close());
  const doc=dom.window.document,root=doc.querySelector('main');
  const now=new Date('2026-11-10T15:10:00Z');
  const row={date:'2026-11-11',round_id:'1700',number:1,home:'<img>',away:'仙台',prediction:'1',actual:'0',
    probabilities:{'1':.55,'0':.30,'2':.15},league:'J1'};
  const rows=[row,{...row,number:2,actual:'1',probabilities:{'1':.4,'0':.3,'2':.3}},
    {...row,round_id:'1701',actual:'2',probabilities:{'1':.712,'0':.1,'2':.189}},
    {...row,date:'2026-11-12',home:'future',round_id:'1702'}];
  const render=()=>renderPerformance(doc,root,{rows},now);
  render();
  return {dom,root,rows,render};
}
test('uses Tokyo dates, normalized risk bands, actual results and escaped evidence',t=>{
  const {root}=fixture(t);
  assert.doesNotMatch(root.textContent,/future|1702/);
  assert.equal(root.querySelector('img'),null);
  assert.equal(root.querySelector('.insight-hero strong').textContent,'33.3%');
  assert.match(root.querySelector('.insights').textContent,/引き分け0 \/ 1/);
  assert.deepEqual([...root.querySelectorAll('.insight-track i')].map(e=>e.style.left),['40%','55%','71.1%']);
  assert.match(root.querySelector('.insights td').textContent,/1701/);
});
test('round selection scopes both charts, survives refresh and clears on missing data',t=>{
  const {dom,root,rows,render}=fixture(t);
  const select=root.querySelector('.insights select');
  select.value='1700';select.dispatchEvent(new dom.window.Event('change'));
  assert.match(root.querySelector('.insights').textContent,/50.0%1 \/ 2試合的中/);
  assert.equal(root.querySelectorAll('.insight-track i').length,2);
  render();
  assert.equal(root.querySelector('.insights select').value,'1700');
  rows.splice(0,2);render();
  assert.equal(root.querySelector('.insights select').value,'');
  rows.length=0;render();
  assert.equal(root.querySelector('.insights'),null);
});
