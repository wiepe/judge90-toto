import{renderGrowth}from'./growth.mjs?v=2f496c571f6e820c';
import{summarizePerformance}from'../scripts/lib/scoring.mjs';
const pct=x=>Number.isFinite(x)?(x*100).toFixed(1)+'%':'未評価',num=x=>Number.isFinite(x)?x.toFixed(4):'未評価';
function el(d,t,text){const e=d.createElement(t);e.textContent=text;return e;}
function table(doc,root,headers,rows){const wrap=el(doc,'div','');wrap.className='table-scroll';const t=doc.createElement('table');for(const[i,row]of[headers,...rows].entries()){const tr=doc.createElement('tr');for(const v of row)tr.append(el(doc,i?'td':'th',String(v)));t.append(tr);}wrap.append(t);root.append(wrap);}
import {riskEstimate} from './forecast-details.mjs';
import {scoreRows} from '../scripts/lib/scoring.mjs';

const outcomes = [['1','ホーム勝ち'],['0','引き分け'],['2','アウェイ勝ち']];
const bands = [['high','40%以下'],['medium','40%超〜55%'],['lower','55%超']];

function renderInsights(doc, root, rows, previous) {
  if (!rows.length) return;
  const section = el(doc, 'div', '');
  section.className = 'insights';
  const heading = el(doc, 'div', '');
  heading.className = 'insight-heading';
  const selector = doc.createElement('select');
  selector.setAttribute('aria-label', '本命の分析対象');
  const ids = [...new Set(rows.map(r => String(r.round_id)))].sort((a,b) => Number(b)-Number(a));
  for (const id of ['', ...ids]) {
    const option = el(doc, 'option', id ? '第'+id+'回' : '全'+ids.length+'回');
    option.value = id;
    selector.append(option);
  }
  if (ids.includes(previous)) selector.value = previous;
  heading.append(el(doc,'h3','本命の的中率'), selector);
  const view = doc.createElement('div');
  view.setAttribute('aria-live','polite');
  section.append(heading,view);
  root.append(section);

  function chart(title, label, groups) {
    const block = el(doc,'div','');
    block.className = 'insight-chart';
    block.append(el(doc,'h4',title),el(doc,'small',label));
    for (const [name, values, marker] of groups) {
      const hits = values.filter(r => r.prediction===r.actual).length;
      const line = el(doc, 'div', '');
      const caption = el(doc, 'div', '');
      caption.className = 'insight-pair';
      caption.append(el(doc,'span',name),el(doc,'strong',values.length
        ? hits+' / '+values.length+'　'+pct(hits/values.length) : '対象なし'));
      const track = el(doc,'div','');
      track.className = 'insight-track';
      track.setAttribute('aria-hidden','true');
      if (values.length) {
        const bar = el(doc,'span','');
        bar.style.width=pct(hits/values.length);
        track.append(bar);
        if (Number.isFinite(marker)) {
          const tick=el(doc,'i','');
          tick.style.left=pct(marker);
          track.append(tick);
          line.append(caption,track,el(doc,'small','平均予測 '+pct(marker)));
        } else {
          line.append(caption,track,el(doc,'small','見逃し '+(values.length-hits)+'試合'));
        }
      } else line.append(caption, track);
      block.append(line);
    }
    return block;
  }

  function update() {
    const chosen = rows.filter(r => !selector.value || String(r.round_id)===selector.value);
    const m = scoreRows(chosen);
    const baseline = m.by_outcome['1'].actual;
    const difference = m.hits-baseline;
    const hero = el(doc,'div','');
    hero.className='insight-hero';
    hero.append(el(doc,'strong',pct(m.accuracy)),el(doc,'span',m.hits+' / '+m.n+'試合的中'));
    const comparison = el(doc,'p','全試合をホーム勝ちとした場合は'+baseline+'試合的中。'+
      (difference ? '本命の方が'+Math.abs(difference)+'試合'+(difference>0?'多く':'少なく')+'的中しました。' : '本命と同数でした。'));
    const grid = el(doc,'div','');
    grid.className = 'insight-grid';
    const byOutcome = outcomes.map(([key,name])=>[name,chosen.filter(r=>r.actual===key)]);
    const byBand = bands.map(([key,name])=>{
      const values=chosen.filter(r=>riskEstimate(r)?.level===key);
      const mean=values.length ? values.reduce((sum,r)=>sum+riskEstimate(r).picked,0)/values.length : null;
      return [name,values,mean];
    });
    grid.append(
      chart('どの結果を拾えたか','的中数 / 実際に起きた試合数',byOutcome),
      chart('本命の予測確率と実績','緑の棒は的中率、縦線は平均予測',byBand)
    );
    const misses = chosen.filter(r=>r.prediction!==r.actual)
      .sort((a,b)=>riskEstimate(b).picked-riskEstimate(a).picked);
    const review = doc.createElement('details');
    review.append(el(doc,'summary','外れた'+misses.length+'試合を本命の予測確率順に見る'));
    if (misses.length) table(doc,review,['回 / No.','対戦','本命 → 結果'],misses.map(r=>[
      r.round_id+' / '+r.number,r.home+' − '+r.away,r.prediction+'（'+pct(riskEstimate(r).picked)+'）→ '+r.actual
    ]));
    view.replaceChildren(hero,comparison,grid,
      el(doc,'p','締切前に公開を確認できた確定試合のみ。部分確定の回も含みます。少数の試合では割合が大きく変動します。'));
    if (misses.length) view.append(review);
  }
  selector.addEventListener('change',update);
  update();
}

export function renderPerformance(doc,root,evaluation,now=new Date(),context={}){
 const previous=root.querySelector('.insights select')?.value;
 root.replaceChildren();if(!evaluation){root.append(el(doc,'p','成績データを取得できません。未評価です。'));return;}
 const s=summarizePerformance(evaluation.rows||[],now),m=s.long_term;
 const rows=(evaluation.rows||[]).filter(r=>/^\d{4}-\d{2}-\d{2}$/.test(r.date)&&r.date<=s.as_of);
 renderInsights(doc,root,rows,previous);
 renderGrowth(doc,root,evaluation,{...context,now});
 root.append(el(doc,'h3','配信証跡付き '+m.n+'試合'),el(doc,'p',m.n?'公開時点が確認できる予測のみ。未確定結果は除外。':'確定した実運用成績がなく、精度・校正は未評価です。'));
 table(doc,root,['期間','試合','的中率','LogLoss','Brier'],[['長期',s.long_term],['直近30日',s.recent_30_days],['直近90日',s.recent_90_days]].map(([n,x])=>[n,x.n,pct(x.accuracy),num(x.logloss),num(x.brier)]));
 root.append(el(doc,'h3','開催回ごとの本命成績'));table(doc,root,['開催回','的中 / 確定','全13試合'],Object.entries(s.by_round).map(([id,x])=>[id,x.hits+' / '+x.n,x.n===13?'全試合照合済み':'未確定・未検証あり']));
 root.append(el(doc,'h3','1・0・2別の検出'));table(doc,root,['結果','実際','本命','適合率','検出率'],['1','0','2'].map(k=>{const x=m.by_outcome?.[k]||{};return[k,x.actual||0,x.picks||0,pct(x.precision),pct(x.recall)];}));
 root.append(el(doc,'h3','リーグ別'));table(doc,root,['リーグ','試合','的中率','LogLoss','Brier'],['J1','J2','J3'].map(k=>{const x=scoreRows(rows.filter(r=>r.league===k));return[k,x.n||0,pct(x.accuracy),num(x.logloss),num(x.brier)];}));
 root.append(el(doc,'h3','本番モデル別の長期成績'));table(doc,root,['モデル','試合','的中率','LogLoss'],Object.entries(s.by_model).map(([k,x])=>[k,x.n,pct(x.accuracy),num(x.logloss)]));
 root.append(el(doc,'h3','本番モデル別・月次推移'));table(doc,root,['年月 / モデル','試合','的中率','LogLoss'],Object.entries(s.by_month_model).map(([k,x])=>[k,x.n,pct(x.accuracy),num(x.logloss)]));
 const details=doc.createElement('details');details.append(el(doc,'summary','確率の校正・引き分け・過去予測を確認'));
 details.append(el(doc,'p','校正誤差（10ビン・macro ECE）：'+num(m.calibration?.macro_ece)+'。標本数に依存する記述統計で、校正済みの保証や採用条件ではありません。'));
 for(const k of['1','0','2']){details.append(el(doc,'h3',k+' の予測確率と実際'));table(doc,details,['確率帯','試合','平均予測','実際の割合'],(m.calibration?.by_outcome[k].bins||[]).map(b=>[pct(b.lower)+'〜'+pct(b.upper),b.n,pct(b.mean_probability),pct(b.observed_rate)]));}
 table(doc,details,['回 / No.','対戦','本命→結果'],s.draw_cases.map(r=>[r.round_id+' / '+r.number,r.home+' − '+r.away,r.prediction+' → '+r.actual+(r.hit?' 的中':' 不的中')]));
 table(doc,details,['回 / No.','対戦','本命→結果'],rows.map(r=>[r.round_id+' / '+r.number,r.home+' − '+r.away,r.prediction+' → '+r.actual]));root.append(details);
 const link=el(doc,'a','開発用のモデル診断を確認');link.href='research/diagnostics.html';root.append(link);
 root.append(el(doc,'p','研究候補は別の固定した未使用期間で評価します。2025年の既評価期間を選択に再利用しません。途中の指標を見て本番モデルを自動交換しません。'));
}
