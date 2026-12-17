import {readFileSync} from 'node:fs';
import {comparePlans} from '../assets/purchase.mjs';

const {rows}=JSON.parse(readFileSync('data/evaluation.json','utf8'));
const rounds=Object.values(Object.groupBy(rows,row=>row.round_id))
  .filter(group=>group.length===13 && new Set(group.map(r=>r.snapshot_id)).size===1 &&
    group.every(r=>['1','0','2'].includes(r.actual)))
  .map(group=>group.sort((a,b)=>a.number-b.number));
if (!rounds.length) throw Error('評価可能な回がありません');
console.log('対象回',rounds.map(group=>group[0].round_id).join(', '));
for (const budget of [100,500,1000,2000,3000]) {
  const totals={};
  for (const group of rounds) {
    const plans=comparePlans(group.map(({number,probabilities})=>({number,probabilities})),budget);
    for (const kind of ['individual','diversified']) {
      const plan=plans[kind];
      const stats=totals[kind]??={chance:0,first:0,hits:0};
      stats.chance+=plan.prizes.estimated_at_least_third_probability;
      stats.first+=plan.estimated_all_13_covered_probability;
      stats.hits+=Number(plan.tickets.some(t=>t.outcomes.filter((k,i)=>k===group[i].actual).length>=11));
    }
  }
  const mean=x=>(100*x/rounds.length).toFixed(4)+'%';
  for (const [kind,s] of Object.entries(totals))
    console.log(budget,kind,'3等以上の平均推定',mean(s.chance),'1等の平均推定',mean(s.first),'実際に11試合以上',s.hits+'/'+rounds.length);
}
