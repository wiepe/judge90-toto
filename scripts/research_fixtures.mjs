// The registered research program accepts dated matches only. Preserve the
// full source file for reconciliation and make a separate, validated view.
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {readJSON,saveJSON} from './lib/operation.mjs';
import {assertValidFixtureDates} from './lib/jleague-fixture-date.mjs';

export function datedFixtures(source){
 const pending=[];
 const leagues=source.leagues.map(group=>{
  assertValidFixtureDates(group.matches,group.league);
  const matches=group.matches.filter(m=>{
   if(m.date===null){pending.push({...m,league:group.league});return false;}
   if(!/^\d{4}-\d{2}-\d{2}$/.test(m.date)||new Date(m.date).toISOString().slice(0,10)!==m.date)
    throw new Error('Invalid match date');
   return true;
  });
  return {...group,matches};
 });
 return {...source,leagues,pending};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const view=datedFixtures(readJSON(process.argv[2]));
 console.log('Undated, unplayed fixtures held out:',view.pending.length);
 saveJSON(process.argv[3],view);
}
