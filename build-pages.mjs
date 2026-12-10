import {readFile, writeFile, mkdir} from 'node:fs/promises';

const liveApi = 'https://kaohsiung-home-watch.expertwarbler4.chatgpt.site/api/listings';
const initial = JSON.parse(await readFile('seed.json', 'utf8'));
let snapshot = initial;
if (process.argv.includes('--live')) {
  const response = await fetch(liveApi, {signal: AbortSignal.timeout(30000)});
  if (!response.ok) throw new Error('物件資料來源 HTTP '+response.status);
  snapshot = await response.json();
  if (!Array.isArray(snapshot.rows) || !snapshot.sources || !Array.isArray(snapshot.rows[0]?.missing)) {
    throw new Error('無法確認來源資料格式');
  }
}
const html = await readFile('index.html', 'utf8');
const sources = await readFile('sources.mjs', 'utf8');
const handler = await readFile('handler.mjs', 'utf8');
const workerCode = 'const html='+JSON.stringify(html)+';\nconst initial='+JSON.stringify(initial)+';\n'+sources+'\n'+handler;
const {default: worker} = await import('data:text/javascript;base64,'+Buffer.from(workerCode).toString('base64'));
const routes = new Map();
const env = {BUCKET:{get:async()=>({json:async()=>snapshot})}};
const serve = async path => {
  const result = await worker.fetch(new Request('https://build.invalid'+path),env,{});
  if (!result.ok) throw new Error('無法產生頁面 '+path);
  return result.text();
};

const home = await serve('/');
const embedded = home.match(/<script id="listings-data" type="application\/json">([\s\S]*?)<\/script>/);
if (!embedded) throw new Error('找不到首頁清單資料');
const data = JSON.parse(embedded[1]);
for (const row of data.rows) {
  if (row.type !== 'auction') continue;
  if (!/^\/auctions\/[A-Za-z0-9_-]+$/.test(row.url)) throw new Error('法拍明細路徑無法辨識');
  routes.set(row.url.slice(1), (await serve(row.url)).replace('href="/homes?type=auction"','href="../../?type=auction"'));
  row.url = '.'+row.url+'/';
}
const embeddedJson = JSON.stringify(data).replaceAll('<','\\u003c');
await mkdir('_site',{recursive:true});
await writeFile('_site/index.html',home.replace(embedded[0],()=>embedded[0].replace(embedded[1],()=>embeddedJson)));
await writeFile('_site/.nojekyll','');
for (const [path,page] of routes) {
  await mkdir('_site/'+path,{recursive:true});
  await writeFile('_site/'+path+'/index.html',page);
}
console.log('已產生首頁和 '+routes.size+' 筆法拍明細。');
