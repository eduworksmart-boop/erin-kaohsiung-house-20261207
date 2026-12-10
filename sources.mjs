export const districts = ['前金','鼓山','鹽埕','三民','左營','鳳山'];
export const salesUrl = 'https://www.sinyi.com.tw/buy/list/Kaohsiung-city/801-804-803-807-813-830-zip/1-1500-price';
const auctionUrl = 'https://www.104woo.com.tw/Search/Index?t=FilterBidList&c=%E9%AB%98%E9%9B%84%E5%B8%82&s=';
const salesPages = 12;
const words = value => String(value ?? '').replace(/<[^>]+>/g,' ').replace(/&nbsp;|&#160;/g,' ').replace(/\s+/g,' ').trim();
function number(value) {
  const m = String(value ?? '').replace(/,/g,'').match(/\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : null;
}
function cls(html, className) {
  return html.match(new RegExp('<(?:span|p|b|div)[^>]*class="[^"]*\\b'+className+'\\b[^"]*"[^>]*>([\\s\\S]*?)</(?:span|p|b|div)>','i'))?.[1] ?? '';
}
async function read(url) {
  const response = await fetch(url,{signal:AbortSignal.timeout(12000)});
  if (!response.ok) throw new Error('來源 HTTP '+response.status);
  return response.text();
}
export function sinyi(html) {
  const json=html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)?.[1];
  const result=json && JSON.parse(json).props?.initialReduxState?.buyReducer;
  if (!result) throw new Error('無法辨識信義房屋資料格式');
  return result;
}
function rating(row) {
  if ((row.price != null && row.price > 1500) || (row.age != null && row.age > 20) ||
      (row.rooms != null && row.rooms < 2) || (row.area != null && row.area < 15) || row.parking === false) return null;
  row.missing = [
    [row.price == null || !row.priceIncludesParking, '含車位總價'],
    [row.parking == null, '坡道平面車位及隨售範圍'],
    [row.rooms == null, '房數'],
    [row.age == null, '屋齡'],
    [row.area == null, '主建物坪數'],
  ].filter(([missing])=>missing).map(([,name])=>name);
  return row;
}
function saleRow(item, details) {
  const district=districts.find(d=>String(item.address).includes('高雄市'+d+'區'));
  if (!district || !/^[a-z\d]+$/i.test(item.houseNo)) return null;
  const parking=details?.parking ?? '';
  return rating({
    id:'sinyi:'+item.houseNo,type:'sale',district,
    title:details?.name ?? item.name,url:'https://www.sinyi.com.tw/buy/house/'+item.houseNo,
    price:number(details?.totalPrice ?? item.totalPrice),
    priceIncludesParking:/本物件含車位|含車位/.test(details?.uniPrice ?? '') && !/不含車位|另計/.test(details?.uniPrice ?? ''),
    parking:/坡道平面/.test(parking) ? true : (parking || item.isParking === false) ? false : null,
    rooms:number(String(details?.layout ?? item.layout).match(/(\d+)房/)?.[1]),
    age:number(details?.age ?? item.age),
    area:number(details?.areaInfo?.find(x=>x.title==='主建物')?.area),
    floor:words(details?.floor ?? item.floor),floors:number(details?.floors ?? item.totalfloor),
  });
}
async function batches(items, fn) {
  const result=[];
  for (let i=0;i<items.length;i+=5) result.push(...await Promise.all(items.slice(i,i+5).map(fn)));
  return result;
}
async function sales() {
  const first=sinyi(await read(salesUrl));
  const count=Number(first.totalCnt);
  if (!Number.isFinite(count) || !Array.isArray(first.list) || (count && first.list.length===0)) throw new Error('搜尋清單無法確認');
  const scanned=Math.min(salesPages,Math.max(1,Math.ceil(count/18)));
  let skipped=0;
  const others=await batches(Array.from({length:scanned-1},(_,i)=>i+2),async page=>{
    try {
      const data=sinyi(await read(salesUrl+'/'+page));
      if (+data.page!==page || !data.list?.length) throw new Error('搜尋分頁無法確認');
      return data.list;
    } catch {
      skipped++;
      return [];
    }
  });
  const items=[...new Map([first.list,...others].flat().map(x=>[x.houseNo,x])).values()].filter(item=>saleRow(item,null));
  let failed=0;
  const rows=await batches(items,async item=>{
    try {
      const details=sinyi(await read('https://www.sinyi.com.tw/buy/house/'+item.houseNo)).contentData;
      if (details?.houseNo!==item.houseNo) throw new Error('物件明細無法確認');
      return saleRow(item,details);
    } catch {
      failed++;
      return saleRow(item,null);
    }
  });
  return {rows:rows.filter(Boolean),partial:skipped>0,coverage:'前 '+scanned+' 頁，來源共 '+count+' 筆'+(skipped?'，'+skipped+' 頁無法讀取':'')+(failed?'，'+failed+' 筆明細無法讀取':'')};
}
export function auctionRows(html) {
  if (!html.includes('案號 / 債務人') || !html.includes('總底價')) throw new Error('無法辨識法拍清單');
  const rows=[];
  for (const [tr] of html.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi)) {
    if (!tr.includes('datath-pa')) continue;
    const address=tr.match(/class="address-text"[^>]*>\s*([\s\S]*?)<\/p>/)?.[1] || '';
    const district=districts.find(d=>new RegExp('<b>\\s*'+d+'(?:區)?\\s*<\\/b>').test(address));
    if (!district) continue;
    const id=tr.match(/\bids="([\w-]+)"/)?.[1];
    const caseNumber=words(cls(tr,'case-number'));
    if (!id || !caseNumber) continue;
    const court=({KSD:'高雄地院',CTD:'橋頭地院',QTD:'橋頭地院'})[id.split('_')[0]] ?? id.split('_')[0];
    const date=tr.match(/class="biddate"[^>]*>\s*(\d{3,4})\/(\d{1,2})\/(\d{1,2})/)?.slice(1);
    const auctionDate=date ? [Number(date[0])+(date[0].length===3?1911:0),date[1].padStart(2,'0'),date[2].padStart(2,'0')].join('-') : '';
    const price=number(tr.match(/class="total-price"[^>]*>([\s\S]*?)<\/span>/)?.[1]);
    const row=rating({id:'woo:'+id,type:'auction',district,title:court+' '+caseNumber,
      location:'高雄市'+district+'區'+words(address.replace(/<b>.*?<\/b>/s,'').replace(/<\d+>/g,'')),
      listedBuildingArea:number(cls(tr,'ping')),
      parkingMentioned:/alt="有停車位"/.test(tr),
      auctionTime:words([...tr.matchAll(/class="biddate"[^>]*>([^<]*)/g)][1]?.[1]).replace('：',':'),
      price,priceIncludesParking:false,parking:null,rooms:null,area:null,
      age:number(cls(tr,'extraNote')),floor:address.match(/(\d+)樓/)?.[1] ?? '',
      floors:number(address.match(/樓\s*<(\d+)>/)?.[1]),court,caseNumber,
      round:words(cls(tr,'beats')),handover:words(cls(tr,'cross')),auctionDate,
    });
    if (row && (!auctionDate || auctionDate>=taipeiDay())) rows.push(row);
  }
  return rows;
}
async function auctions() {
  const urls=['C','D'].map(x=>auctionUrl+x);
  const results=await Promise.all(urls.map(async url=>auctionRows(await read(url))));
  return {rows:[...new Map(results.flat().map(row=>[row.id,row])).values()],coverage:'透明房訊公開清單，高雄 500 萬以上的大樓／一樓分類'};
}
export const taipeiDay = () => new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Taipei'});
export async function update(previous={rows:[],sources:{}}) {
  const now=new Date().toISOString();
  const results=await Promise.allSettled([sales(),auctions()]);
  const sources={...previous.sources};
  const rows=[];
  for (const [i,type] of ['sale','auction'].entries()) {
    const result=results[i];
    const prior=previous.rows.filter(row=>row.type===type);
    if (result.status==='rejected') {
      sources[type]={...sources[type],error:String(result.reason.message ?? result.reason)};
      rows.push(...prior);
      continue;
    }
    sources[type]={success:now,coverage:result.value.coverage};
    const old=new Map(prior.map(row=>[row.id,row]));
    if(result.value.partial) {
      const freshIds=new Set(result.value.rows.map(row=>row.id));
      rows.push(...prior.filter(row=>!freshIds.has(row.id)));
    }
    for (const row of result.value.rows) {
      const earlier=old.get(row.id);
      row.change=!sources[type] || !previous.sources[type]?.success ? '' :
        !earlier ? '新出現' :
        row.auctionDate!==earlier.auctionDate && row.auctionDate ? '開標日期異動' :
        row.round!==earlier.round && row.round ? '拍次異動' :
        row.price != null && earlier.price != null && row.price<earlier.price ? '降價' : '';
      rows.push(row);
    }
  }
  rows.sort((a,b)=>(Number(b.floors>=15)-Number(a.floors>=15))||((a.price??Infinity)-(b.price??Infinity))||a.id.localeCompare(b.id));
  return {day:taipeiDay(),attempt:now,sources,rows};
}
