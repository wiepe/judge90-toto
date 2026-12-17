/** Rectangular single/double/triple portfolios. Estimates assume independent games.
 * No payout, profit or empirically calibrated hit-rate is inferred here.
 */
export function optimizePortfolio(matches, budget, { maximumBudget = 1000000 } = {}) {
  if (matches?.length !== 13) throw new Error('Exactly 13 matches required');
  if (!Number.isSafeInteger(budget) || budget < 100 || budget > maximumBudget) throw new Error(`Budget must be an integer between 100 and ${maximumBudget} yen`);
  if (new Set(matches.map(m=>m.number)).size !== 13) throw new Error('Duplicate match numbers');
  const prepared=matches.map(m=>{
    if (!Number.isInteger(m.number)||m.number<1||m.number>13) throw new Error('Invalid match number');
    const probabilities=m.probabilities||m.p;
    const p=['1','0','2'].map(k=>[k,probabilities?.[k]]);
    if(p.some(([,v])=>!Number.isFinite(v)||v<0||v>1)||Math.abs(p.reduce((s,[,v])=>s+v,0)-1)>.002)throw new Error('Invalid probabilities');
    // Stored UI predictions are rounded; normalize that small rounding error explicitly.
    const total=p.reduce((s,[,v])=>s+v,0);p.forEach(x=>x[1]/=total);
    p.sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]));
    return {number:m.number,options:[1,2,3].map(n=>({number:m.number,type:['single','double','triple'][n-1],outcomes:p.slice(0,n).map(x=>x[0]),coverage:p.slice(0,n).reduce((s,x)=>s+x[1],0)}))};
  }).sort((a,b)=>a.number-b.number);
  let states=new Map([[1,{log:0,selections:[]}]]);
  for(const m of prepared){
    const next=new Map();
    for(const [combinations,state] of states)for(const option of m.options){
      const count=combinations*option.outcomes.length;
      if(count*100>budget)continue;
      const log=state.log+Math.log(option.coverage);
      if(!next.has(count)||next.get(count).log<log)next.set(count,{log,selections:[...state.selections,option]});
    }
    states=next;
  }
  const [combinations,best]=[...states].sort((a,b)=>b[1].log-a[1].log||a[0]-b[0])[0];
  return {budget_limit_yen:budget,unit_price_yen:100,combinations,cost_yen:combinations*100,
    estimated_all_13_covered_probability:Math.exp(best.log),
    assumption:'Product of modeled per-match coverage probabilities, assuming independent outcomes; not a validated actual winning probability.',
    expected_return:null,payout_estimate:null,selections:best.selections};
}

function normalizedMatches(matches){
  if(matches?.length!==13||new Set(matches.map(m=>m.number)).size!==13||matches.some(m=>!Number.isInteger(m.number)||m.number<1||m.number>13))throw new Error('Verified match numbers 1..13 required');
  return [...matches].sort((a,b)=>a.number-b.number).map(m=>{const raw=m.probabilities||m.p;const sum=['1','0','2'].reduce((s,k)=>s+raw?.[k],0);if(!['1','0','2'].every(k=>Number.isFinite(raw?.[k])&&raw[k]>=0&&raw[k]<=1)||Math.abs(sum-1)>.002)throw new Error('Invalid probabilities');return {...m,p:Object.fromEntries(['1','0','2'].map(k=>[k,raw[k]/sum]))};});
}
const assumption='各試合が独立で、通常どおり13試合が成立する仮定。モデル確率に基づく計算で実証済み当選確率ではありません。賞金・期待収益は不明。';
/** Distinct individually listed tickets. Top K maximizes modeled 13/13 mass, not expected payout. */
export function optimizeTickets(matches,budget){
  if(!Number.isSafeInteger(budget)||budget<100||budget>3000)throw new Error('Individual ticket budget must be 100..3000 yen');
  const games=normalizedMatches(matches),limit=Math.floor(budget/100);
  const order=games.map(m=>Object.entries(m.p).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])));
  const key=ranks=>ranks.reduce((s,r,i)=>s+r*3**i,0);
  const node=ranks=>({ranks,key:key(ranks),log:ranks.reduce((s,r,i)=>s+Math.log(order[i][r][1]),0)});
  const start=node(Array(13).fill(0)),queue=[start],seen=new Set([start.key]),tickets=[];
  while(queue.length&&tickets.length<limit){
    queue.sort((a,b)=>b.log-a.log||a.key-b.key);const best=queue.shift();if(!Number.isFinite(best.log))break;
    tickets.push({outcomes:best.ranks.map((r,i)=>order[i][r][0]),probability:Math.exp(best.log)});
    for(let i=0;i<13;i++){if(best.ranks[i]===2)continue;const ranks=[...best.ranks];ranks[i]++;const next=node(ranks);if(!seen.has(next.key)){seen.add(next.key);queue.push(next);}}
  }
  const prizes=ticketPrizeProbabilities(games,tickets);
  return {budget_limit_yen:budget,cost_yen:tickets.length*100,combinations:tickets.length,estimated_all_13_covered_probability:prizes.highest_prize['1'],prizes,tickets,objective:'同じ13試合の個別買い目から、独立仮定の全13試合的中確率を最大化。1〜3等合計や期待収益の最適化ではありません。',assumption,expected_return:null,payout_estimate:null};
}
/** Exact unions of Hamming shells up to distance 2; never add overlapping ticket probabilities. */
export function ticketPrizeProbabilities(matches,tickets){
  const games=normalizedMatches(matches),labels=['1','0','2'],weights=Array.from({length:13},(_,i)=>3**i),events=new Map();
  if(!tickets.length||tickets.length>30)throw new Error('1..30 individual tickets required');
  const seen=new Set();
  for(const ticket of tickets){
    const t=ticket.outcomes;
    if(t?.length!==13||t.some(k=>!labels.includes(k)))throw new Error('Invalid ticket');
    const code=t.reduce((s,k,i)=>s+labels.indexOf(k)*weights[i],0);if(seen.has(code))throw new Error('Duplicate ticket');seen.add(code);
    function add(outcomes,distance){const code=outcomes.reduce((s,k,i)=>s+labels.indexOf(k)*weights[i],0);const old=events.get(code);if(old){old.mask|=1<<distance;return;}events.set(code,{mask:1<<distance,p:outcomes.reduce((p,k,i)=>p*games[i].p[k],1)});}
    add(t,0);
    for(let i=0;i<13;i++)for(const a of labels){if(a===t[i])continue;const one=[...t];one[i]=a;add(one,1);
      for(let j=i+1;j<13;j++)for(const b of labels){if(b===t[j])continue;const two=[...one];two[j]=b;add(two,2);}
    }
  }
  const highest={'1':0,'2':0,'3':0,none:0},any={'1':0,'2':0,'3':0};
  for(const {mask,p}of events.values()){
    const best=mask&1?'1':mask&2?'2':'3';highest[best]+=p;
    for(let i=0;i<3;i++)if(mask&(1<<i))any[String(i+1)]+=p;
  }
  highest.none=Math.max(0,1-highest['1']-highest['2']-highest['3']);
  return {highest_prize:highest,any_ticket_exact_prize:any,estimated_at_least_third_probability:Math.min(1,highest['1']+highest['2']+highest['3']),assumption,warning:'最高等級の1・2・3は排他的。各等級に少なくとも1口は重複し得るため合計しない。公式の中止・みなし的中裁定は未反映。',expected_return:null,payout_estimate:null};
}

// Encode an outcome vector by ranks (0 = favorite) in base three.
// Split the product so that looking up a result needs only one multiply.
function resultMass(games) {
  function products(group) {
    return group.reduce((prev, game) =>
      Object.values(game.p).sort((a,b)=>b-a).flatMap(p => prev.map(x=>x*p)), [1]);
  }
  const low = products(games.slice(0,6)), high = products(games.slice(6));
  return code => low[code % low.length] * high[Math.floor(code / low.length)];
}

// Include all changes to at most two picks, plus three second choices.
// The bounded search keeps mobile work independent of the full 3^13 space.
function candidateCodes() {
  const codes = [0];
  for (let i=0; i<13; i++) {
    const a = 3**i;
    codes.push(a,2*a);
    for (let j=0; j<i; j++) {
      const b = 3**j;
      codes.push(a+b,a+2*b,2*a+b,2*a+2*b);
      for (let k=0; k<j; k++) codes.push(a+b+3**k);
    }
  }
  return codes;
}

function winningResults(code) {
  const results = [code];
  for (let i=0; i<13; i++) {
    const step = 3**i, rank = Math.floor(code/step)%3;
    for (let r=0; r<3; r++) {
      if (r===rank) continue;
      const one = code+(r-rank)*step;
      results.push(one);
      for (let j=0; j<i; j++) {
        const unit = 3**j, original = Math.floor(code/unit)%3;
        for (let s=0; s<3; s++) if (s!==original) results.push(one+(s-original)*unit);
      }
    }
  }
  return results;
}

/** Greedy weighted coverage of 11+ correct. Compare with both existing plans. */
export function diversifyTickets(matches, individual, rectangular) {
  const metric = plan => plan.prizes.estimated_at_least_third_probability;
  const fallback = metric(rectangular)>metric(individual) ? rectangular : individual;
  const games = normalizedMatches(matches), mass = resultMass(games);
  const order = games.map(game => Object.keys(game.p).sort((a,b)=>game.p[b]-game.p[a]));
  const tickets = [individual.tickets[0]];
  if (individual.combinations>1) {
    const covered = new Uint8Array(3**13);
    for (const code of winningResults(0)) covered[code]=1;
    const candidates = candidateCodes().slice(1).map(code => ({
      code, results:winningResults(code), bound:Infinity
    }));
    while (tickets.length<individual.combinations) {
      let best, gain=0;
      // Marginal gains can only decrease as results become covered.
      for (const item of candidates) {
        if (item.bound<=gain) continue;
        let added=0;
        for (const code of item.results) if (!covered[code]) added+=mass(code);
        item.bound=added;
        if (added>gain) { best=item; gain=added; }
      }
      if (!best) break;
      for (const code of best.results) covered[code]=1;
      best.bound=0;
      tickets.push({outcomes:order.map((keys,i)=>keys[Math.floor(best.code/3**i)%3]), probability:mass(best.code)});
    }
  }
  const prizes = ticketPrizeProbabilities(games,tickets);
  const plan = prizes.estimated_at_least_third_probability > metric(fallback) ? {tickets,prizes} : fallback;
  return {
    tickets:plan.tickets, prizes:plan.prizes, combinations:plan.tickets.length,
    estimated_all_13_covered_probability:plan.prizes.highest_prize['1'],
    cost_yen:plan.tickets.length*100, budget_limit_yen:individual.budget_limit_yen,
    objective:'11試合以上的中する結果の範囲を広げる近似探索', assumption,
    expected_return:null, payout_estimate:null
  };
}
