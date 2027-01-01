import { seasonData } from './overseas.mjs';
import { load } from 'cheerio';
import { fetchText } from './http.mjs';
import { matchFixture, teamRegistry } from './teams.mjs';

export const gameInfoURL = id => {
  if (!/^\d+$/.test(String(id))) throw new Error('Invalid official game ID');
  return 'https://store.toto-dream.com/dcs/subos/screen/pi03/spin002/PGSPIN00201InitRivalTeamData.form?popup=disp&gameid='+id;
};

// Only an explicit, identity-checked official cup label establishes unsupported
// scope. Missing fixtures, unknown clubs, malformed pages and access failures
// remain errors; none can masquerade as a healthy waiting state.
export function verifyCupGame(html, match, resolve=teamRegistry()) {
  const $=load(html);
  const heading=$('#contents table.type1').first().children('thead').find('th');
  const title=heading.text().replace(/\s+/g,' ').trim();
  if(heading.length!==1 || !/^リーグカップ戦\s*-/.test(title)) throw new Error('Missing league fixture; official competition is not verified as league cup');
  const date=/(\d{4})年(\d{1,2})月(\d{1,2})日/.exec(title);
  if(!date || `${date[1]}-${date[2].padStart(2,'0')}-${date[3].padStart(2,'0')}`!==match.match_date) throw new Error('Official cup date mismatch');
  const name=selector=>{
    const values=$(selector).map((_,e)=>$(e).text().trim()).get().filter(x=>/^.+勝ち$/.test(x));
    if(values.length!==1) throw new Error('Official cup team identity missing/ambiguous');
    return values[0].replace(/勝ち$/,'');
  };
  if(resolve(name('td.win1')).id!==resolve(match.home).id || resolve(name('td.win2')).id!==resolve(match.away).id) throw new Error('Official cup teams mismatch');
  return {number:match.number,home:match.home,away:match.away,match_date:match.match_date,official_game_id:match.official_game_id,competition:'league_cup',label:'リーグカップ戦',source_url:gameInfoURL(match.official_game_id)};
}

export async function inspectRoundSupport(round,fixtures,{fetcher=fetchText,now=new Date()}={}) {
  if(round.matches?.length!==13) throw new Error('Support check requires 13 official matches');
  const unsupported=[];
  for(const match of round.matches){
    try{matchFixture(match,fixtures);}
    catch(e){
      if (/^Unknown team:/.test(e.message)) {
        unsupported.push(await inspectOverseas(match, fetcher, now));
        continue;
      }
      // Ambiguous matches, completed games and registry errors need a fix.
      if(!/^Fixture must match exactly once:.*\(0\)$/.test(e.message)) throw e;
      unsupported.push(verifyCupGame(await fetcher(gameInfoURL(match.official_game_id)),match));
    }
  }
  if(unsupported.length===13 && unsupported.every(m=>m.season))
    return {supported:true,unsupported:[],overseas:unsupported};
  const unavailable=unsupported.filter(m=>!m.season);
  // Mixed domestic/overseas model bundles are still unsupported; do not return
  // an empty reason list just because every overseas row has season data.
  return {supported:unsupported.length===0,unsupported:(unavailable.length?unavailable:unsupported).map(({season,...m})=>m)};
}

// Public toto 1682 fixture list and its per-game data pages, checked 2026-12-13 JST.
// https://store.toto-dream.com/dcs/subos/screen/pi01/spin000/PGSPIN00001DisptotoLotInfo.form?holdCntId=1682
// Some overseas win cells contain only 勝ち. Compare BOTH official ordered
// team image IDs instead. Never register these aliases as J.League team IDs.
const teams = new Map();
function register(competition, rows) {
  for (const [id, ...names] of rows) {
    for (const name of names) {
      const key = name.normalize('NFKC');
      if (teams.has(key) && teams.get(key).id !== id) throw new Error('Ambiguous overseas team alias: '+name);
      teams.set(key, {id, competition});
    }
  }
}
register('独1', [
  ['058','ﾚｳﾞｧｰ','バイヤー・レヴァークーゼン'], ['054','ﾌﾗﾝｸﾌﾙ','アイントラハト・フランクフルト'],
  ['049','ﾏｲﾝﾂ','ＦＳＶマインツ０５'], ['152','ｹﾙﾝ','１．ＦＣケルン'],
  ['050','ﾌﾗｲﾌﾞﾙ','ＳＣフライブルク'], ['051','ｼｭﾂｯﾄ','シュツットガルト'],
  ['274','ｳﾆｵﾝ','ウニオン・ベルリン'], ['062','ﾎｯﾌｪﾝ','ホッフェンハイム'],
  ['056','ｼｬﾙｹ','シャルケ０４'], ['064','ﾒﾝﾍﾝ','ボルシア・メンヘングラードバッ'],
  ['048','ｱｳｸﾞｽ','ＦＣアウグスブルク'], ['153','ﾊﾟｰﾀﾞｰ','ＳＣパーダーボルン'],
  ['488','ｴﾙﾌｪｱ','エルフェアスベルク'], ['060','ﾊﾝﾌﾞﾙｶ','ハンブルガー'],
  ['206','ﾗｲﾌﾟﾂｨ','ＲＢライプツィヒ'], ['063','ﾄﾞﾙﾄ','ボルシア・ドルトムント'],
  ['057','バイエルン・ミュンヘン']
]);
register('英1', [
  ['098','ﾌﾞﾗｲﾄﾝ','ブライトンアンドホーヴアルビオ'], ['086','ｲﾌﾟｽ','イプスウィッチ・タウン'],
  ['082','ﾏﾝC','マンチェスター・シティ'], ['080','ﾊﾙｼﾃｨ','ハル・シティ'],
  ['084','ﾘｳﾞｧﾌﾟ','リヴァプール'], ['077','ﾄﾃﾅﾑ','トテナム・ホットスパー'],
  ['105','ﾘｰｽﾞ','リーズ・ユナイテッド'], ['081','ﾌﾗﾑ','フラム'],
  ['085','ﾎﾞﾝﾏｳｽ','ＡＦＣボーンマウス'], ['302','ｺｳﾞｪﾝﾄ','コヴェントリー・シティ']
]);

// Verified via round 1688 and ordered official game logos on 2027-01-01.
// These cup participants are identities only: no league membership is inferred.
register(null, [
  ['101','ボルトン・ワンダラーズ'], ['096','バーンリーＦＣ'],
  ['071','クリスタル・パレス'], ['093','ノッティンガム・フォレスト'],
  ['066','アストン・ヴィラ'], ['160','ブリストル・シティー'],
  ['073','サンダーランド'], ['102','ミドルスブラ']
]);

export function knownOverseasRound(round) {
  return round.matches?.length===13 && round.matches.every(m=>
    [m.home,m.away].every(name=>teams.has(name.normalize('NFKC'))));
}

async function inspectOverseas(match, fetcher, now) {
  const [home, away] = [match.home, match.away].map(n => teams.get(n.normalize('NFKC')));
  if(!home||!away){
    const missing=[!home?match.home:null,!away?match.away:null].filter(Boolean);
    throw new Error('Unknown team: '+missing.join(' / ')+' (official match '+match.number+', game '+match.official_game_id+'). Register a verified alias/ID before publishing.');
  }
  if(home.id===away.id)throw new Error('Overseas team identity mismatch');
  const source_url = gameInfoURL(match.official_game_id);
  const $ = load(await fetcher(source_url));
  const table = $('#contents table.type1').first();
  const heading = table.children('thead').find('th');
  const title = heading.text().replace(/\s+/g, ' ').trim();
  const parts = /^(独1|英1) - 第\d+節 (\d{4})年(\d{1,2})月(\d{1,2})日 /.exec(title)
    || /^(FA杯) - (\d{4})年(\d{1,2})月(\d{1,2})日 /.exec(title);
  if (heading.length !== 1 || !parts || (parts[1]!=='FA杯' && (parts[1]!==home.competition || parts[1]!==away.competition)) ||
      [parts[2],parts[3].padStart(2,'0'),parts[4].padStart(2,'0')].join('-') !== match.match_date) {
    throw new Error('Overseas competition or game date mismatch');
  }
  const images = table.find('tbody th img');
  const expected = [home,away].map(team => 'https://store.toto-dream.com/img_system/taisen_team_data/'+team.id+'_lo_s.gif');
  if (images.length !== 2 || expected.some((src,i) => images.eq(i).attr('src') !== src)) {
    throw new Error('Overseas team identity mismatch');
  }
  if(parts[1]==='FA杯')return {number:match.number,home:match.home,away:match.away,
    match_date:match.match_date,official_game_id:match.official_game_id,
    competition:'overseas_cup',label:'FAカップ',source_url};
  return {number:match.number, home:match.home, away:match.away, match_date:match.match_date,
    official_game_id:match.official_game_id, competition:'overseas_league',season:seasonData($,table,title,match,home,away,now),
    label:parts[1] === '独1' ? 'ドイツ1部' : 'イングランド1部', source_url};
}
