import{diversifyTickets,optimizeTickets,optimizePortfolio,ticketPrizeProbabilities}from'../scripts/lib/portfolio.mjs?v=0599e7fccba35542';
const pct=v=>(v*100).toFixed(4)+'%';
function el(doc,tag,text,cls){const e=doc.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;}
const outcomeLabels={'1':'ホーム勝ち','0':'引き分け','2':'アウェイ勝ち'};
const outcomeColors={'1':'home','0':'draw','2':'away'};
function matchRows(doc,selections,byNumber){
 const list=el(doc,'div',undefined,'selection-grid');
 for(const selection of selections){
  const match=byNumber.get(selection.number),row=el(doc,'div',undefined,'purchase-match');row.dataset.number=String(selection.number);
  const heading=el(doc,'div',undefined,'purchase-match-heading');
  const teams=el(doc,'div',undefined,'purchase-teams');
  teams.append(el(doc,'span',match?.home||'ホーム名未取得','purchase-home'),el(doc,'small','vs'),el(doc,'span',match?.away||'アウェイ名未取得','purchase-away'));
  heading.append(el(doc,'span','No.'+selection.number,'match-no'),teams);
  const choices=el(doc,'div',undefined,'purchase-choices');
  for(const key of selection.outcomes)choices.append(el(doc,'span',key+' '+outcomeLabels[key],'purchase-outcome '+outcomeColors[key]));
  choices.append(el(doc,'small',({single:'シングル',double:'ダブル',triple:'トリプル'})[selection.type]));
  row.append(heading,choices);list.append(row);
 }
 return list;
}
function ticketViewer(doc,details,plan,byNumber,recheck){
 const label=el(doc,'label','表示する口（各100円）','ticket-picker'),select=el(doc,'select');
 plan.tickets.forEach((_,i)=>{const option=el(doc,'option',String(i+1)+'口目 / '+plan.tickets.length+'口');option.value=String(i);select.append(option);});label.append(select);
 const preview=el(doc,'div',undefined,'ticket-preview');
 const draw=()=>{
  preview.replaceChildren();if(recheck&&!recheck()){preview.textContent='最新性を確認できないため、購入候補を停止しています。';return;}
  const ticket=plan.tickets[Number(select.value)];
  preview.append(el(doc,'p','No.1→13：'+ticket.outcomes.join(' '),'ticket-line'),matchRows(doc,ticket.outcomes.map((key,i)=>({number:i+1,outcomes:[key],type:'single'})),byNumber));
 };
 select.onchange=draw;details.append(label,preview);draw();
}
export function comparePlans(matches,budget){
 if(![100,500,1000,2000,3000].includes(budget))throw new Error('Unsupported budget');
 const individual=optimizeTickets(matches,budget),rectangular=optimizePortfolio(matches,budget);
 // Materialize only this bounded rectangular purchase (<=30 tickets); distinct
 // tickets let the same exact-union method handle overlapping prize events.
 let rows=[[]];for(const s of rectangular.selections)rows=rows.flatMap(r=>s.outcomes.map(k=>[...r,k]));
 rectangular.tickets=rows.map(outcomes=>({outcomes}));rectangular.prizes=ticketPrizeProbabilities(matches,rectangular.tickets);
 const shared=individual.tickets.filter(t=>rows.some(r=>r.join('')===t.outcomes.join(''))).length;
 return{diversified:diversifyTickets(matches,individual,rectangular),individual,rectangular,shared_tickets:shared,combined_cost_yen:null,high_payout_available:false};
}
export function renderPurchase(doc,container,{current,predictions,evaluation,getCurrent,getUnavailableMessage},budget=1000){
 container.replaceChildren();if(!current||(getCurrent&&!getCurrent())){container.textContent=getUnavailableMessage?'購入候補を停止しています。'+getUnavailableMessage():'最新性を確認できないため、購入候補を停止しています。';return;}
 const buttons=el(doc,'div',undefined,'budget-buttons');
 for(const amount of[100,500,1000,2000,3000]){const b=el(doc,'button',amount.toLocaleString('ja-JP')+'円');b.type='button';b.dataset.amount=String(amount);b.setAttribute('aria-pressed',String(amount===budget));b.onclick=()=>renderPurchase(doc,container,{current,predictions,evaluation,getCurrent,getUnavailableMessage},amount);buttons.append(b);}container.append(buttons);
 try{const plans=comparePlans(predictions.matches,budget),byNumber=new Map(predictions.matches.map(m=>[m.number,m]));
 const titles={diversified:'3等以上を優先 · 分散した個別口',individual:'全13試合的中を優先 · 個別口',rectangular:'入力をまとめる · ダブル／トリプル'};
 const chance=plan=>plan.prizes.estimated_at_least_third_probability;
 const gain=chance(plans.diversified)-chance(plans.individual);
 container.append(el(doc,'p','3等以上は、いずれかの口で11試合以上当たることです。3案は同時に購入せず、目的に合わせて1案を選んでください。'));
 for(const [kind,title] of Object.entries(titles)){
  const plan=plans[kind];
  const panel=el(doc,'article',undefined,'panel purchase-plan');panel.dataset.kind=kind;
  panel.append(el(doc,'h3',title),el(doc,'p',plan.combinations+'口 · '+plan.cost_yen.toLocaleString('ja-JP')+'円 ／ 上限 '+budget.toLocaleString('ja-JP')+'円'),el(doc,'strong','3等以上の推定 '+pct(chance(plan))));
  if(kind==='diversified')panel.append(el(doc,'p',gain<0.0000005?'この予算では1等優先案と推定差はほぼありません。':'1等優先案より3等以上の推定が '+(gain*100).toFixed(4)+' ポイント高くなります。1等の確率は下がる場合があります。'));
  panel.append(el(doc,'p','最高等級別：1等 '+pct(plan.prizes.highest_prize['1'])+' ／ 2等 '+pct(plan.prizes.highest_prize['2'])+' ／ 3等 '+pct(plan.prizes.highest_prize['3']),'muted'));
  panel.append(el(doc,'p','対戦カードはホーム → アウェイの順。1＝ホーム勝ち・0＝引き分け・2＝アウェイ勝ち。','muted'));
  if(kind==='rectangular')panel.append(matchRows(doc,plan.selections,byNumber));
  const details=el(doc,'details');details.open=kind==='diversified';details.append(el(doc,'summary',kind==='individual'?'購入候補を対戦カードで見る':'展開した個別口を確認'));
  ticketViewer(doc,details,plan,byNumber,()=>{
   if(!getCurrent||getCurrent())return true;
   container.textContent='最新性を確認できないため、購入候補を停止しています。';return false;
  });panel.append(details);
  container.append(panel);
 }
 container.append(el(doc,'p','1等優先案とまとめ入力案に共通する買い目は '+plans.shared_tickets+'口。重複購入を有効口数に加算していません。','muted'),el(doc,'p','分散案は重複する当せん結果を除いて候補を比較します。最適解や収益は保証されません。試合間の独立と通常の13試合成立を仮定。確率の誤差・試合間の相関・中止裁定は未反映。','caution'));
 const n=evaluation?.overall?.n||0;container.append(el(doc,'p','確率校正：'+(n?n+'試合で観測中。詳細は成績画面へ。':'実運用の確定結果がなく未評価。')+' 推定を実証済み当選確率として扱わないでください。','caution'));
 }catch{container.append(el(doc,'p','対象試合または確率が不正です。候補の計算を停止しました。','danger'));}
}
