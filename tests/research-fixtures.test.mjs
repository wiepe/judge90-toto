import test from 'node:test';
import assert from 'node:assert/strict';
import {datedFixtures} from '../scripts/research_fixtures.mjs';
test('only explicitly pending, unplayed games can be held out of dated research',()=>{
 const pending={date:null,score:null,date_pending:true};
 const source={leagues:[{league:'J1',matches:[{date:'2026-12-12',score:'1-2'},pending]}]};
 const output=datedFixtures(source);
 assert.equal(output.pending.length,1);
 assert.equal(output.leagues[0].matches.length,1);
 assert.equal(source.leagues[0].matches.length,2);
 for(const invalid of [{score:'1-0'},{date_pending:false},{date:'2026-02-30',date_pending:false}]){
  source.leagues[0].matches[1]={...pending,...invalid};
  assert.throws(()=>datedFixtures(source));
 }
});
