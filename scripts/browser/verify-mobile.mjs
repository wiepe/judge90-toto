import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {readFileSync,mkdirSync} from 'node:fs';
import {resolve,extname} from 'node:path';
import assert from 'node:assert/strict';
import {dashboardFiles} from '../../tests/helpers/dashboard-fixture.mjs';
import {reviewRounds} from '../lib/round-review.mjs';
const fixtures=dashboardFiles();
const root=process.cwd(),prediction=fixtures['predictions.json'],out=resolve('work/mobile-verification');mkdirSync(out,{recursive:true});
const types={'.svg':'image/svg+xml','.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json'};
const labFixture=JSON.parse(readFileSync('data/lab.json','utf8'));
fixtures['data/lab.json']={...labFixture,dataset_id:prediction.dataset_id,round_id:prediction.round_id,replay:true};
let warmOldUI=false;
const oldPurchase="export function renderPurchase(doc,root){root.textContent='No.1 2 シングル（旧表示）';}";
const server=createServer((req,res)=>{
 try{
  const url=new URL(req.url,'http://localhost');let path=decodeURIComponent(url.pathname);if(path==='/')path='/index.html';
  if(path.includes('..')||path.includes('/.')||!types[extname(path)])throw new Error('Forbidden');
  const file=resolve(root,'.'+path);if(!file.startsWith(root+'/'))throw new Error('Forbidden');
  res.setHeader('Content-Type',types[extname(path)]);
  res.setHeader('Cache-Control',extname(path)==='.html'?'no-store':'public, max-age=86400');
  let body=Object.hasOwn(fixtures,path.slice(1))?JSON.stringify(fixtures[path.slice(1)]):readFileSync(file,'utf8');
  if(warmOldUI){
   if(path==='/index.html'||path==='/assets/dashboard.mjs')body=body.replace(/\?v=[a-f0-9]+/g,'');
   if(path==='/assets/purchase.mjs')body=oldPurchase;
   if(path==='/assets/dashboard.css')body+='.selection-grid{grid-template-columns:repeat(3,minmax(0,1fr))}';
  }
  res.end(body);
 }catch{res.statusCode=404;res.end('Not found');}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']}: {})});
const errors=[],writes=[];
async function pageFor(width){const page=await browser.newPage({viewport:{width,height:851},deviceScaleFactor:1});page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(r.method()!=='GET')writes.push(r.url());});await page.clock.install({time:new Date(prediction.updated_at)});return page;}
try{
 for(const width of[360,393,412,768]){
  const page=await pageFor(width);
  await page.goto(base+'/lab.html?match=2');
  await page.locator('.feature').waitFor();
  assert.equal(await page.locator('#picks button').count(),13);
  assert.match(await page.locator('#status').textContent(),/事後/);
  await page.locator('#sort').click();
  await page.locator('#picks button').first().click();
  assert.equal(await page.locator('#picks button[aria-pressed=true]').count(),1);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await page.goto(base);await page.locator('.match-card').first().waitFor();assert.equal(await page.locator('#quickPicks strong').count(),13);
  assert.equal(await page.locator('#quickPicks .pick-probability').count(),13);await page.locator('#quickPicks button').first().click();assert.equal(await page.locator('.match-card details').first().getAttribute('open'),'');await page.clock.fastForward(61000);assert.equal(await page.locator('.match-card details').first().getAttribute('open'),'');await page.evaluate(()=>scrollTo(0,0));
  const strip=await page.locator('#quickPicks').boundingBox();assert.ok(strip.y+strip.height<760,'All thirteen picks must fit in the initial viewport');
  for(const tab of['forecast','purchase','performance']){await page.locator(`.bottom-nav a[href="#${tab}"]`).click();await page.locator('#'+tab).waitFor({state:'visible'});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`${width}px ${tab} overflows`);}
  await page.locator('.bottom-nav a[href="#purchase"]').click();await page.locator('#purchase').waitFor({state:'visible'});
  for(const budget of[100,500,1000,2000,3000]){await page.locator(`[data-amount="${budget}"]`).click();assert.equal(await page.locator('.purchase-plan').count(),3);assert.equal(await page.locator(`[data-amount="${budget}"]`).getAttribute('aria-pressed'),'true');}
  const rectangular=page.locator('[data-kind="rectangular"]');
  assert.equal(await rectangular.locator(':scope > .selection-grid .purchase-home').count(),13);
  assert.equal(await rectangular.locator(':scope > .selection-grid .purchase-away').first().textContent(),prediction.matches[0].away);
  // Long names wrap instead of losing the opponent or overflowing a Pixel screen.
  await rectangular.locator('.purchase-home').first().evaluate(e=>e.textContent='北海道コンサドーレ札幌');
  await rectangular.locator('.purchase-away').first().evaluate(e=>e.textContent='ヴァンフォーレ甲府');
  await rectangular.scrollIntoViewIfNeeded();await page.screenshot({path:resolve(out,`purchase-teams-${width}.png`)});
  const diversified=page.locator('[data-kind="diversified"]');assert.equal(await diversified.locator('details').getAttribute('open'),'');
  await diversified.locator('select').selectOption('29');
  assert.equal(await diversified.locator('.ticket-preview .purchase-home').count(),13);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`${width}px ticket details overflow`);
  await diversified.locator('select').scrollIntoViewIfNeeded();await page.screenshot({path:resolve(out,`purchase-ticket-${width}.png`)});
  await page.locator('.bottom-nav a[href="#forecast"]').click();await page.screenshot({path:resolve(out,`forecast-${width}.png`),fullPage:true});await page.close();
 }
 // A completed, synthetic previous round: names, scores and saved explanations
 // must remain readable when all match details are expanded on a small phone.
 for(const width of[360,393,412]){
  const page=await pageFor(width);
  const rows=prediction.matches.map((m,i)=>({...m,date:'2026-10-24',round_id:'1665',actual:i===8?'0':m.prediction,published_at:'2026-10-23T00:00:00Z',snapshot_id:'a'.repeat(64),review_context:{score:i===8?'0-0':'2-0',saved_reasons:['テスト専用：公開時の根拠'],data_notes:[]}}));
  await page.route('**/data/evaluation.json?*',route=>route.fulfill({json:{...fixtures['data/evaluation.json'],round_reviews:reviewRounds(rows)}}));
  await page.goto(base+'/?review-test#performance');
  await page.locator('.round-review > details').first().waitFor();
  assert.equal(await page.locator('.round-review > details').count(),13);
  await page.locator('.round-review > details').evaluateAll(items=>items.forEach(d=>d.open=true));
  const text=await page.locator('.round-review').textContent();
  assert.ok(text.includes('ホーム9 ― アウェイ9：0-0 ／ 不的中'));
  assert.ok(text.includes('テスト専用：公開時の根拠'));
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`${width}px round review overflows`);
  await page.locator('.round-review').scrollIntoViewIfNeeded();
  await page.screenshot({path:resolve(out,`round-review-${width}.png`)});await page.close();
 }
 // Revisit with an HTTP cache containing the old unversioned module graph.
 const cached=await pageFor(393);warmOldUI=true;
 await cached.goto(base+'/?cache-prime#purchase');
 await cached.getByText('No.1 2 シングル（旧表示）',{exact:true}).waitFor();
 await cached.evaluate(()=>localStorage.setItem('cache-test-private-sentinel','preserve'));
 warmOldUI=false;
 await cached.goto(base+'/?screen=teams#purchase');
 await cached.locator('[data-kind="diversified"] .purchase-home').first().waitFor();
 assert.equal(await cached.locator('[data-kind="rectangular"] > .selection-grid .purchase-home').count(),13);
 assert.equal(await cached.locator('[data-kind="diversified"] details').getAttribute('open'),'');
 assert.equal(await cached.evaluate(()=>localStorage.getItem('cache-test-private-sentinel')),'preserve');
 assert.equal(await cached.evaluate(()=>getComputedStyle(document.querySelector('.selection-grid')).gridTemplateColumns.split(' ').length),1);
 await cached.close();
 // Simulate acquisition failure, stale data, closed sales and generation races.
 for(const mode of['error','stale','closed','mixed','invalid','unsupported','unavailable']){
  const page=await pageFor(393);await page.route('**/*.json?*',async route=>{const path=new URL(route.request().url()).pathname.slice(1);const d=Object.hasOwn(fixtures,path)?structuredClone(fixtures[path]):JSON.parse(readFileSync(resolve(root,path)));
   if(mode==='error'&&path==='data/update_status.json'){d.state='error';d.error='simulated outage';}
   if(mode==='unsupported'&&path==='data/update_status.json'){d.state='idle';d.reason='unsupported_competition';d.target_round_id='1672';d.message='第1672回は未対応のリーグカップ戦を含むため予測の対応待ちです。';}
   if(mode==='unavailable'&&path==='data/update_status.json'){d.state='idle';d.reason='official_game_data_unavailable';d.target_round_id='1678';d.message='第1678回は公式の対戦チームデータ・試合IDが提供されていないため予測できません。';}
   if(mode==='stale'&&path==='predictions.json')d.updated_at=new Date(Date.parse(prediction.updated_at)-7*3600000).toISOString();
   if(mode==='closed'&&path==='predictions.json')d.sales_close_at=prediction.updated_at;
   if(mode==='mixed'&&path==='recommendation.json')d.dataset_id='different';
   if(mode==='invalid'&&path==='predictions.json')d.matches[0].probabilities['1']=9;
   await route.fulfill({json:d});});await page.goto(base+'/#purchase');await page.waitForFunction(()=>document.getElementById('purchaseState').textContent!=='読込中 · 購入候補は停止中');assert.equal(await page.locator('.purchase-plan').count(),0,mode+' must stop buying');
   if(mode==='unsupported'){assert.match(await page.locator('#purchaseContent').textContent(),/1672.*リーグカップ戦/);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await page.screenshot({path:resolve(out,'unsupported-purchase-393.png')});await page.locator('.bottom-nav a[href="#forecast"]').click();assert.match(await page.locator('#roundTitle').textContent(),/保存予測/);await page.screenshot({path:resolve(out,'unsupported-forecast-393.png')});}
   if(mode==='unavailable'){
    assert.match(await page.locator('#purchaseContent').textContent(),/1678.*提供されていない/);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    await page.screenshot({path:resolve(out,'unavailable-purchase-393.png')});
    await page.locator('.bottom-nav a[href="#forecast"]').click();
    assert.match(await page.locator('#purchaseState').textContent(),/1678.*データの提供なし/);
    assert.match(await page.locator('#roundTitle').textContent(),/保存予測/);
    assert.equal(await page.locator('.match-card').count(),13);
    await page.screenshot({path:resolve(out,'unavailable-forecast-393.png')});
   }
   await page.close();
 }
 const diagnostic=await pageFor(393);await diagnostic.goto(base+'/research/diagnostics.html');await diagnostic.locator('#diagnostics table').first().waitFor();assert.equal(await diagnostic.locator('#diagnostics>details').count(),8);assert.equal(await diagnostic.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await diagnostic.close();
 const page=await pageFor(393);await page.goto(base+'/#performance');assert.equal(await page.evaluate(()=>localStorage.length),0,'Opening the site must not create purchase records');
 await page.locator('input[name=passphrase]').fill('synthetic-test-passphrase');await page.getByRole('button',{name:'開く / 初回作成'}).click();await page.locator('input[name=round]').fill('1668');await page.locator('textarea[name=tickets]').fill('1111111111111');await page.locator('input[name=amount]').fill('100');await page.locator('input[name=confirmed]').check();await page.getByRole('button',{name:'実購入として保存'}).click();await page.getByText('実際の購入として暗号化保存しました。',{exact:true}).waitFor();
 const raw=await page.evaluate(()=>localStorage.getItem('judge90.private-ledger.v1'));assert.doesNotMatch(raw,/round_id|1111111111111/);
 await page.locator('.bottom-nav a[href="#forecast"]').click();await page.locator('.bottom-nav a[href="#performance"]').click();await page.locator('#performance').waitFor({state:'visible'});await page.locator('input[name=passphrase]').waitFor();await page.locator('input[name=passphrase]').fill('synthetic-test-passphrase');await page.getByRole('button',{name:'開く / 初回作成'}).click();await page.getByText('購入総額 100円',{exact:false}).waitFor();await page.clock.fastForward(301000);await page.locator('input[name=passphrase]').waitFor();
 // Minute revalidation must remove purchase candidates when freshness expires.
 await page.locator('.bottom-nav a[href="#purchase"]').click();await page.clock.fastForward(7*3600000);assert.equal(await page.locator('.purchase-plan').count(),0);await page.close();
 assert.deepEqual(errors,[]);assert.deepEqual(writes,[]);console.log(JSON.stringify({widths:[360,393,412,768],screens:3,budgets:5,failure_states:7,private_encryption:true,auto_lock:true,old_cache_recovery:true,external_writes:writes.length,errors:errors.length}));
}finally{await browser.close();await new Promise(r=>server.close(r));}
