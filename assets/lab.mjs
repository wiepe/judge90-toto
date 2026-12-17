const names={production:'公開予測',online_goals:'得点モデル',logistic:'勝分敗の回帰',draw_specialist:'引き分け専用',ensemble:'3モデル平均'};
const pct=v=>Number.isFinite(v)?(100*v).toFixed(1)+'%':'—';
const num=v=>Number.isFinite(v)?v.toFixed(4):'—';
const $=id=>document.getElementById(id);
function el(tag,text,cls){
 const n=document.createElement(tag);
 if(text!=null)n.textContent=text;
 if(cls)n.className=cls;
 return n;
}
function table(headers,rows){
 const t=el('table');
 for(const [i,row] of [headers,...rows].entries()){
  const tr=el('tr');
  row.forEach(value=>tr.append(el(i?'td':'th',value)));
  t.append(tr);
 }
 return t;
}
function modelLine(label,p,cls=''){
 const row=el('div',null,'model '+cls);
 row.append(el('b',label));
 for(const [k,title,rgb] of [['1','ホーム','0,147,104'],['0','引分','232,157,31'],['2','アウェイ','49,102,203']]){
  const item=el('span',p?pct(p[k]):title);
  if(p){
   item.style.background='rgba('+rgb+','+Math.min(.43,p[k]*.53)+')';
   if(p[k]===Math.max(...Object.values(p)))item.className='best';
  }
  row.append(item);
 }
 return row;
}
function showMatch(m,lab){
 const f=m.features, panel=el('div',null,'panel');
 const top=el('div',null,'feature'),team=el('div'),draw=el('div');
 team.append(el('small','No. '+m.number+'　'+m.league+'　'+m.match_date),el('h3',m.home+' vs '+m.away));
 draw.append(el('small','引き分け専用'),el('strong',pct(m.models.draw_specialist['0'])));
 top.append(team,draw);
 panel.append(top,modelLine('予測確率',null,'head'));
 for(const [key,label] of Object.entries(names))panel.append(modelLine(label,m.models[key],key==='draw_specialist'?'selected':''));
 panel.append(el('p','枠線は各モデルの最大値。専用モデルは引き分けを先に推定し、残りをホームとアウェイの勝率に配分します。','muted'));
 panel.append(el('h3','日程と出場情報'));
 const sides=el('div',null,'sides');
 for(const side of ['home','away']){
  const tile=el('div',null,'tile'),days=f[side+'_rest_days'],count=f[side+'_absences'];
  tile.append(el('b',m[side]),el('div',days==null?'前戦不明':'前戦から'+days+'日'),el('div','過去14日間 '+f[side+'_played_14d']+'試合'),el('b',count==null?'欠場人数 未確認':'欠場確認 '+count+'人'));
  for(const r of m[side+'_reports']){
   if(!/^https:\/\/www\.jleague\.jp\/news\/article\/\d+\/?$/.test(r.source_url))continue;
   const a=el('a',r.player+' · '+(r.type==='suspension'?'出場停止':r.confirmed?'負傷欠場':'負傷報道・出否未定')+' ↗');
   a.href=r.source_url;tile.append(a);
  }
  sides.append(tile);
 }
 panel.append(sides,el('p','日程は取得済みのリーグ戦のみ。欠場はJリーグ公式の直近ニュースで対象試合を特定できた分のみ。未確認は欠場ゼロを意味しません。','muted'));
 const state={ok:'公式ニュース確認済み',partial:'一部の情報のみ取得',unavailable:'欠場データなし',closed:'取得期間外'};
 panel.append(el('p',(state[lab.availability]||'取得状況不明')+' ／ '+(f.absences_trained?'欠場実績を回帰モデルに反映':'欠場実績の学習は標本不足のため保留'),'muted'));
 if(m.scenario){
  panel.append(el('h3','欠場の影響を仮定した場合'),modelLine('試算のみ',m.scenario),el('p','3モデル平均から、確認済みの欠場者1人につき該当チームの勝ちの重みを約3%ずつ下げ、合計を100%に戻した参考値。各チーム3人まで。実測した効果ではありません。','muted'));
 }
 $('detail').replaceChildren(panel);
}
function init(lab,p,status){
 if(p?.matches?.some(m=>['独1','英1'].includes(m.league))){
  $('status').textContent='第'+p.round_id+'回は海外リーグのため、Jリーグ用の比較モデルと欠場情報は対象外です。';
  $('compare').hidden=$('history').hidden=true;
  return;
 }
 if(!lab?.dataset_id||lab.dataset_id!==p?.dataset_id||lab.round_id!==p.round_id||lab.matches.length!==13)throw Error('stale');
 const query=new URLSearchParams(location.search);
 const wrong=query.has('dataset')&&query.get('dataset')!==lab.dataset_id;
 let selected=wrong?1:Number(query.get('match'))||1,sorted=false;
 const saved=lab.replay||status?.state!=='success'||status.dataset_id!==lab.dataset_id||Date.now()>=Date.parse(p.sales_close_at)||Date.now()-Date.parse(p.updated_at)>21600000;
 $('status').textContent=(wrong?'開催回が変わりました。':'')+'第'+lab.round_id+'回 · '+(lab.replay?'保存回を事後に再計算':saved?'保存分':'試合前の参考予測')+' ／ 本番の買い目には未反映';
 function render(){
  const list=[...lab.matches].sort((a,b)=>sorted?b.models.draw_specialist['0']-a.models.draw_specialist['0']:a.number-b.number);
  if(!list.some(m=>m.number===selected))selected=list[0].number;
  $('picks').replaceChildren();
  for(const m of list){
   const b=el('button');
   b.append(el('small','No.'+m.number),el('b',pct(m.models.draw_specialist['0'])));
   b.setAttribute('aria-label',m.home+'対'+m.away+' 引き分け '+pct(m.models.draw_specialist['0']));
   b.setAttribute('aria-pressed',String(selected===m.number));
   b.onclick=()=>{
    selected=m.number;
    for(const btn of $('picks').children)btn.setAttribute('aria-pressed',String(b===btn));
    showMatch(m,lab);
   };
   $('picks').append(b);
   if(selected===m.number)showMatch(m,lab);
  }
 }
 $('sort').onclick=()=>{sorted=!sorted;$('sort').setAttribute('aria-pressed',String(sorted));render()};
 render();
 const rows=Object.entries(lab.development).map(([key,o])=>[names[key]||'現行式の近似',pct(o.accuracy),num(o.draw_brier),o.draw_hits+' / '+o.draw_picks]);
 $('records').append(el('p','2024年の開発用リーグ戦 '+lab.development.current.n+'試合。2022年以降の過去成績から日付順に再計算。現行式の近似では対戦履歴の範囲が本番と異なります。'),table(['モデル','的中率','引分誤差','引分的中 / 指名'],rows),el('p','引分誤差は引き分けに対するブライアスコア。0に近いほど良好です。指名は引き分けを本命にした試合数です。','muted'));
}
function weekly(w){
 const root=$('review');
 if(!w){root.textContent='週次データを取得できません。';return}
 root.append(el('small','照合済み '+w.verified_n+'試合　／　'+new Date(w.checked_at).toLocaleString('ja-JP',{timeZone:'Asia/Tokyo'})+' JST'),el('p',w.summary));
 for(const o of w.weaknesses){
  const d=el('details'),track=el('div',null,'track'),bar=el('i');
  bar.style.width=pct(o.accuracy);track.append(bar);
  d.append(el('summary',o.label+'　'+o.hits+' / '+o.n+' 的中　'+pct(o.accuracy)),el('p',o.note));
  root.append(d,track);
 }
 root.append(el('h3','補正案の再検証 · '+w.test_rounds+'回 / '+w.test_n+'試合'));
 if(w.test_n){
  const rows=[{label:'公開予測',...w.baseline},...w.challengers].map(r=>[r.label,r.hits,pct(r.accuracy),num(r.logloss)]);
  root.append(table(['比較対象','的中','的中率','LogLoss'],rows));
 }
 const n=w.paired?.production?.n;
 root.append(el('h3','比較モデルの試合前記録'));
 if(n){
  root.append(el('p','同じ回の公開予測と照合できた '+n+'試合。事後計算は除外。'));
  root.append(table(['比較対象','的中率','引分的中','LogLoss'],Object.entries(w.paired).map(([k,r])=>[names[k],pct(r.accuracy),r.draw_hits,num(r.logloss)])));
 }else root.append(el('p','記録開始後、試合前に計算を終えた13試合の結果がそろうと比較が始まります。'));
 root.append(el('p','毎週月曜、以前の開催回だけで補正を決め、次の開催回で比較。LogLossは確率の誤差で、小さいほど良好です。区分には重複があります。','muted'));
}
async function read(path){
 try{const r=await fetch(path,{cache:'no-store'});return r.ok?await r.json():null}catch{return null}
}
const [lab,p,status,w]=await Promise.all(['data/lab.json','predictions.json','data/update_status.json','data/weekly_review.json'].map(read));
try{init(lab,p,status)}catch{
 $('status').textContent='比較データを確認できません。更新をお待ちください。';
 $('compare').hidden=$('history').hidden=true;
}
weekly(w);
if(['#weekly','#history','#compare'].includes(location.hash))document.querySelector(location.hash)?.scrollIntoView();
