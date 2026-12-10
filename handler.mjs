let active;
async function snapshot(env) {
  if (!env.BUCKET) return initial;
  const object=await env.BUCKET.get('current.json');
  if(!object) return {...initial,day:null};
  const data=await object.json();
  return data.revision===2 ? data : {...data,day:null};
}
async function refresh(env, previous) {
  if(!env.BUCKET || previous.day===taipeiDay()) return previous;
  if(!active) active=update(previous).then(async data=>{
    data.revision=2;
    await env.BUCKET.put('current.json',JSON.stringify(data));
    return data;
  }).finally(()=>{active=undefined;});
  return active;
}
const initialAuctions=new Map(initial.rows.filter(row=>row.type==='auction').map(row=>[row.id,row]));
function auctionBulletin(row) {
  // The publisher's filename is independent of the listing's case number.
  return row.id==='woo:KSD_306437' && row.auctionDate==='2026-12-23' && row.round==='二拍'
    ? 'https://tfasc.blob.core.windows.net/importbulletin/115%E9%9B%84%E9%87%91%E8%81%B7341_%282%29.pdf'
    : null;
}
function publicSnapshot(data) {
  return {...data,rows:data.rows.map(row=>{
    if(row.type!=='auction') return row;
    return {...initialAuctions.get(row.id),...row,bulletinUrl:auctionBulletin(row),url:'/auctions/'+encodeURIComponent(row.id.replace(/^woo:/,''))};
  })};
}
const escapeHtml=value=>String(value ?? '').replace(/[&<>"']/g,char=>({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;',
})[char]);
function auctionPage(row, source) {
  const date=row.auctionDate && [row.auctionDate,row.auctionTime].filter(Boolean).join(' ');
  const timePassed=row.auctionDate && (row.auctionDate<taipeiDay() ||
    (row.auctionDate===taipeiDay() && /^\d{2}:\d{2}$/.test(row.auctionTime) &&
      new Date(row.auctionDate+'T'+row.auctionTime+':00+08:00')<=new Date()));
  const fields=[
    ['行政區',row.district+'區'],
    ['物件地址',row.location],
    ['拍賣法院',row.court],
    ['案號',row.caseNumber],
    ['投標時間（台灣時間）',date],
    ['拍次',row.round],
    ['開標狀態',timePassed?'已過表定投標時間，開標結果待確認':'請以正式公告為準'],
    ['本拍底價',row.price==null?null:row.price.toLocaleString('zh-TW')+' 萬元'],
    ['點交',row.handover],
    ['屋齡',row.age==null?null:row.age+' 年'],
    ['物件所在樓層',row.floor?row.floor+' 樓':null],
    ['全棟樓層',row.floors==null?null:row.floors+' 樓'],
    ['來源標示的房屋坪數',row.listedBuildingArea==null?null:row.listedBuildingArea+' 坪（主建物坪數待確認）'],
    ['車位',row.parkingMentioned?'來源標有車位，車位類型及拍賣範圍待確認':'車位資料待確認'],
  ];
  const updated=source?.success && new Intl.DateTimeFormat('zh-TW',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Taipei'}).format(new Date(source.success));
  return `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(row.title)}｜高雄找房</title>
<style>body{margin:0;background:#f6f8f6;color:#142f2b;font:1rem/1.6 system-ui,sans-serif}main{max-width:720px;margin:auto;padding:24px}a{color:#08664e}h1{line-height:1.2;overflow-wrap:anywhere}dl{background:#fff;border:1px solid #d8e4dc;border-radius:12px;padding:8px 16px}dl div{display:grid;grid-template-columns:minmax(7rem,1fr) 2fr;gap:12px;padding:9px 0}dl div+div{border-top:1px solid #d8e4dc}dt{font-weight:650}dd{margin:0;overflow-wrap:anywhere}.meta{color:#405d55}</style></head>
<body><main><a href="/homes?type=auction">返回法拍清單</a><h1>${escapeHtml(row.title)}</h1>
<dl>${fields.map(([label,value])=>`<div><dt>${label}</dt><dd>${escapeHtml(value || '待確認')}</dd></div>`).join('')}</dl>
${row.bulletinUrl?`<p><a href="${row.bulletinUrl}" target="_blank" rel="noopener">查看二拍公告 PDF</a></p>`:''}
<p>符合條件仍待確認：${escapeHtml(row.missing?.join('、') || '請核對正式公告')}</p>
<p class="meta">資料來源：透明房訊公開清單${updated?' ・ 最後成功更新 '+escapeHtml(updated):''}。拍賣範圍、底價和開標狀態以正式公告為準。</p>
</main></body></html>`;
}
export default {
  async fetch(request,env,ctx) {
    const path=new URL(request.url).pathname;
    if(request.method!=='GET' && request.method!=='HEAD') return new Response('Method not allowed',{status:405});
    const caseId=path.match(/^\/auctions\/([A-Za-z0-9_-]+)\/?$/)?.[1];
    if(path==='/' || path==='/homes' || path==='/homes/' || caseId) {
      const headers={'content-type':'text/html;charset=utf-8','cache-control':'no-store','x-robots-tag':'noindex'};
      if(request.method==='HEAD' && !caseId) return new Response(null,{headers});
      const data=await snapshot(env).catch(()=>{
        const sources=Object.fromEntries(Object.entries(initial.sources).map(([type,source])=>[
          type,{...source,error:'無法載入最新紀錄'},
        ]));
        return {...initial,sources};
      });
      const visible=publicSnapshot(data);
      if(caseId){
        const row=visible.rows.find(item=>item.type==='auction' && item.id==='woo:'+caseId);
        if(!row) return new Response(request.method==='HEAD'?null:'<meta charset="utf-8"><p>這筆案件目前未列在清單中。</p><a href="/homes?type=auction">返回法拍清單</a>',{status:404,headers});
        return new Response(request.method==='HEAD'?null:auctionPage(row,visible.sources.auction),{headers});
      }
      const json=JSON.stringify(visible).replaceAll('<','\\u003c');
      return new Response(html.replace('<!-- LISTINGS_DATA -->',()=>json),{headers});
    }
    if(path==='/api/listings'){
      let data=await snapshot(env);
      if(request.method==='GET' && data.day!==taipeiDay()) {
        // The caller supplies no data. Refreshes ingest only the fixed public sources.
        const pending=refresh(env,data);
        ctx.waitUntil(pending.catch(console.error));
        if(request.url.endsWith('?refresh=1')) data=await pending;
      }
      return Response.json(publicSnapshot(data),{headers:{'cache-control':'no-store','x-robots-tag':'noindex'}});
    }
    return new Response('Not found',{status:404});
  }
};
