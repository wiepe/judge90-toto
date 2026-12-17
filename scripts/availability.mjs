import { load } from 'cheerio';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchText } from './lib/http.mjs';
import { readJSON,saveJSON } from './lib/operation.mjs';
import { teamRegistry } from './lib/teams.mjs';

const origin='https://www.jleague.jp';
const day=86400000;
const sides=['home','away'];
const norm=s=>s.normalize('NFKC').trim();
const resolveTeam=teamRegistry();
function team(name){
  try{return resolveTeam(name).id;}catch{return null;}
}
const pad=n=>String(n).padStart(2,'0');
const article=/^https:\/\/www\.jleague\.jp\/news\/article\/\d+\/$/;

// The league publishes a rolling list, not a complete register of fitness.
// A linked article must match its canonical URL and have a timestamp in JST.
export function parseArticle(html,source_url){
  const $=load(html);
  const body=$('.p-news-details__content');
  if(!article.test(source_url)||$('link[rel="canonical"]').attr('href')!==source_url||
     body.length!==1||body.find('h1').length!==1)throw Error('article_identity');
  const title=norm(body.find('h1').text());
  const dates=body.find('p').map((_,p)=>$(p).text().trim()).get()
    .map(t=>/^(\d{4})\/(\d{1,2})\/(\d{1,2}) \([日月火水木金土]\) (\d{1,2}):(\d{2})$/.exec(t)).filter(Boolean);
  if(dates.length!==1)throw Error('publication_date');
  const [,y,m,d,h,min]=dates[0];
  const stamp=Date.parse(y+'-'+pad(m)+'-'+pad(d)+'T'+pad(h)+':'+min+':00+09:00');
  if(!Number.isFinite(stamp)||new Date(stamp+9*3600000).getUTCDate()!==+d)throw Error('publication_date');
  const base={published_at:new Date(stamp).toISOString(),source_url};
  if(title.startsWith('出場停止選手のお知らせ')){
    const rows=[];
    const tables=body.find('table').filter((_,t)=>$(t).find('thead th').map((_,c)=>norm($(c).text())).get().join('|')==='選手|チーム|前回の停止|今回の停止|出場停止試合');
    if(tables.length!==1)throw Error('suspension_table');
    let prior;
    tables.find('tbody tr').each((_,tr)=>{
      const cells=$(tr).children('td,th').map((_,cell)=>norm($(cell).text())).get();
      if(cells.length!==5)throw Error('suspension_row');
      if(cells[0]&&cells[1])prior={player:cells[0],club:team(cells[1])};
      else if(cells.slice(0,4).some(Boolean))prior=null;
      const game=/^(\d{4})\/(\d{2})明治安田(J[123])リーグ第\d+節第\d+日\((\d{1,2})\/(\d{1,2})\)$/.exec(cells[4]);
      if(!game||!prior?.club||(+game[1]+1)%100!==+game[2])return;
      const year=+game[1]+Number(+game[4]<7);
      rows.push({...base,...prior,type:'suspension',league:game[3],date:year+'-'+pad(game[4])+'-'+pad(game[5])});
    });
    return rows;
  }
  const injury=/^(?:GK|DF|MF|FW)([^、・【】と]{1,35}?)(?:の負傷|が全治[^【]+の負傷).*?【([^】]+)】$/.exec(title);
  if(!injury||!team(injury[2]))throw Error('injury_identity');
  return [{...base,type:'injury',player:injury[1],club:team(injury[2]),text:norm(body.find('p').map((_,e)=>$(e).text()).get().join('。'))}];
}

// Never derive a confirmed absence from an estimated recovery duration.
// Require the named player, exact fixture date, opponent and definite wording.
function explicitlyOut(report,match,side){
  const [,month,date]=match.match_date.split('-').map(Number);
  const rival=team(match[side==='home'?'away':'home']);
  return !!rival&&report.text.split(/[。！？\n]/).some(sentence=>{
    const link=/^(.{1,35}?)(?:選手)?は(\d{1,2})月(\d{1,2})日に(?:行われる|開催される)(?:明治安田(J[123])リーグ第\d+節の)?(.+?)戦を(?:欠場する|欠場します|欠場することが決定しました)$/.exec(sentence.trim());
    return link&&link[1]===report.player&&+link[2]===month&&+link[3]===date&&(!link[4]||link[4]===match.league)&&team(link[5])===rival;
  });
}

export async function collectAvailability(round,{now=()=>new Date(),fetcher=fetchText}={}){
  const close=Date.parse(round.sales_close_at);
  const start=now().getTime();
  const data={round_id:round.round_id,fetched_at:new Date(start).toISOString(),state:'closed',sources:[],matches:[]};
  for(const {number,home,away,match_date} of round.matches){
    data.matches.push({number,home,away,match_date,home_absences:null,away_absences:null,
      home_confirmed_at:null,away_confirmed_at:null,home_reports:[],away_reports:[]});
  }
  if(round.source==='official_toto_overseas')return {...data,state:'not_applicable'};
  if(!(start<close&&start>=Date.parse(round.sales_open_at)))return data;
  const reports=[],links=new Set();
  let failed=false,blocked=false,parsed=0;
  const started=performance.now();
  async function request(url){
    if(performance.now()-started>85000){blocked=true;failed=true;return;}
    try{
      const body=await fetcher(url,{attempts:1,timeoutMs:9000});
      data.sources.push(url);
      return body;
    }catch(e){
      failed=true;
      if(/robots\.txt|HTTP (401|403|429)/.test(e.message))blocked=true;
    }
  }
  for(const league of ['j1','j2','j3']){
    if(blocked)break;
    const html=await request(origin+'/'+league+'/news/');
    if(!html)continue;
    const $=load(html);
    const items=$('a[href^="/news/article/"]');
    if(!items.length)failed=true;
    items.each((_,a)=>{
      const href=$(a).attr('href').split('?')[0];
      if(article.test(origin+href)&&/出場停止選手のお知らせ|負傷/.test($(a).text()))links.add(origin+href);
    });
  }
  if(links.size>14)failed=true;
  for(const url of [...links].slice(0,14)){
    if(blocked)break;
    const html=await request(url);
    if(!html)continue;
    try{reports.push(...parseArticle(html,url));parsed++;}catch{failed=true;}
  }
  const end=now().getTime();
  data.fetched_at=new Date(end).toISOString();
  if(!(start<=end&&end<close))return data;
  data.state=failed?(parsed?'partial':'unavailable'):'ok';
  for(const [i,match] of round.matches.entries()){
    const kickoff=Date.parse(match.match_date+'T'+match.kickoff+':00+09:00');
    if(!(end<kickoff))continue;
    const row=data.matches[i];
    for(const side of sides){
      const seen=new Set();
      const club=team(match[side]);
      if(!club||match[side+'_team_id']&&match[side+'_team_id']!==club)continue;
      for(const r of reports){
        const published=Date.parse(r.published_at);
        if(r.club!==club||published>start||kickoff-published>35*day)continue;
        if(r.type==='suspension'&&(r.date!==match.match_date||r.league!==match.league))continue;
        const confirmed=r.type==='suspension'||explicitlyOut(r,match,side);
        const {player,published_at,source_url,type}=r;
        if(row[side+'_reports'].some(x=>x.source_url===source_url&&x.player===player))continue;
        row[side+'_reports'].push({type,player,confirmed,published_at,source_url});
        if(confirmed)seen.add(player.replace(/\s/g,''));
      }
      if(seen.size){
        row[side+'_absences']=seen.size;
        row[side+'_confirmed_at']=data.fetched_at;
      }
    }
  }
  return data;
}

export async function writeAvailability(root=process.cwd(),options){
  const round=readJSON(join(root,'data/toto_matches.json'));
  if(!/^\d+$/.test(round.round_id))throw Error('Invalid round ID');
  const report=await collectAvailability(round,options);
  saveJSON(join(root,'data/availability.json'),report);
  if(['partial','ok'].includes(report.state)){
    const filename=round.round_id+'-'+Date.parse(report.fetched_at)+'.json';
    saveJSON(join(root,'data/availability-history',filename),report);
  }
  return report;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const result=await writeAvailability();
  console.log('J.League availability',result.round_id,result.state,result.sources.length);
}
