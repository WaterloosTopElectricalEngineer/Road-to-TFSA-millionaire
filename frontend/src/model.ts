export type Horizon = {value:number; excess:number|null; date:string}
export type Trade = {
  id:string; signalKey?:string; retired?:string; filingId:string; member:string; name:string; state:string; party:string|null; current:boolean|null; chamber:string;
  ticker:string|null; company:string; asset:string|null; action:string; trade:string; filed:string;
  publication:string|null; discovered:string; retrieved:string; available:string; entry:string|null;
  low:number; high:number|null; midpoint:number|null; owner:string; url:string; source:string; amendment:string;
  delay:number; publicDelay:number|null; latestPrice:number|null; priceDate:string|null; entryPrice:number|null;
  executionPrice:number|null; executionReturn:number|null; executionExcess:number|null; post:number|null; excess:number|null;
  dashboardGainDates?:Record<string,string>;
  dashboardGains?:Record<string,number>;
  horizons:Record<string,Horizon>;
}
export type Prices = Record<string, Record<string,[number,number]>>
export type EventReturn={ticker:string;value:number;start:string;end:string}
export type Snapshot = {
  fdaReturns?:Record<string,EventReturn[]>;
  form4Returns?:Record<string,EventReturn[]>;
  dashboardPricing?:{source:string;checked:string;start:string;end:string}|null;
  status:string; error?:string; attempted?:string; updated:string|null; asof?:string; provider?:string; sourceGenerated?:string; sourceChecked?:string;
  pricing?:string; filingStart?:string; pricingDate?:string; mode?:string; years?:number[]; limit?:number; reviewed?:number; failed?:number;
  coverage?:[string,string]; trades:Trade[]; history?:Trade[]; prices:Prices;
}
export const empty:Snapshot = {status:'unconfigured',updated:null,trades:[],prices:{}}
export const average = (values:number[]) => values.length ? values.reduce((a,b)=>a+b,0)/values.length : null
export const number = (value:number|null|undefined, digits=0) => value == null ? '—' : value.toLocaleString('en-US',{maximumFractionDigits:digits})
export const percent = (value:number|null|undefined, unit='%') => value == null ? '—' : (value>0?'+':'')+number(value,2)+unit
export const currency = (value:number|null|undefined, digits=0) => value==null?'—':value.toLocaleString('en-US',{style:'currency',currency:'USD',maximumFractionDigits:digits,minimumFractionDigits:digits})
export const amount = (row:Trade) => currency(row.low)+(row.high==null?'+':' – '+currency(row.high))
export const days = (first:string, last:string) => (Date.parse(last.slice(0,10))-Date.parse(first.slice(0,10)))/86_400_000
export const recent = (date:string|null, today:string, window:number) => date!==null && days(date,today)>=0 && days(date,today)<window
export const sale = (row:Trade) => row.action.toLowerCase().includes('sale')
export const companyKey=(row:{country?:string;company:string})=>(row.country?'ca:':'')+row.company.trim().toLocaleLowerCase('en-US')
export const href = (kind:string,id?:string) => '#/'+kind+(id?'/'+encodeURIComponent(id):'')
export function groups<T>(rows:T[], key:(row:T)=>string) {
  const result = new Map<string,T[]>()
  for(const row of rows) {
    const id=key(row)
    const bucket=result.get(id)
    if(bucket) bucket.push(row)
    else result.set(id,[row])
  }
  return result
}
export function values(rows:Trade[], key:(row:Trade)=>number|null|undefined) {
  return rows.map(key).filter((value):value is number=>value!=null)
}
export function summarize(rows:Trade[], today:string, start:string, periodEnd=today) {
  const buys=rows.filter(row=>row.action==='Purchase' && row.asset==='ST')
  const sample=buys.filter(row=>row.horizons['21'])
  const fixed=values(sample,row=>row.horizons['21'].value)
  const excess=values(sample,row=>row.horizons['21'].excess)
  const delays=rows.map(row=>row.delay).sort((a,b)=>a-b)
  const mid=(delays.length-1)/2
  const active=rows.filter(row=>recent(row.trade,today,30))
  const latestTrade=rows.map(row=>row.trade).sort().at(-1)??''
  const mean21=average(fixed)
  return {
    trades:rows.length, recent:active.length, purchases:active.filter(row=>row.action==='Purchase').length,
    sales:active.filter(sale).length, latestTrade, latestFiling:rows.map(row=>row.filed).sort().at(-1)??'',
    daysSince:latestTrade?days(latestTrade,today):null,
    monthly:rows.length/Math.max(1,(days(start,periodEnd)+1)/30.4375),
    avgDelay:average(delays), medDelay:delays.length?(delays[Math.floor(mid)]+delays[Math.ceil(mid)])/2:null,
    execution:average(values(buys,row=>row.executionReturn)), executionExcess:average(values(buys,row=>row.executionExcess)),
    post:average(values(buys,row=>row.post)), mean21, mean63:average(values(buys,row=>row.horizons['63']?.value)),
    median21:median(fixed), deviation:fixed.length>1&&mean21!==null?Math.sqrt(fixed.reduce((sum,value)=>sum+(value-mean21)**2,0)/(fixed.length-1)):null,
    excess:average(excess), win:fixed.length?100*fixed.filter(value=>value>0).length/fixed.length:null,
    beat:excess.length?100*excess.filter(value=>value>0).length/excess.length:null, sample:sample.length,
    symbols:new Set(sample.map(row=>row.ticker)).size
  }
}
function median(values:number[]) {
  if(!values.length) return null
  const sorted=[...values].sort((a,b)=>a-b),mid=(sorted.length-1)/2
  return (sorted[Math.floor(mid)]+sorted[Math.ceil(mid)])/2
}
export type Stats = ReturnType<typeof summarize>

const torontoFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone:'America/Toronto',year:'numeric',month:'short',day:'numeric',
  hour:'numeric',minute:'2-digit',timeZoneName:'short'
})
export function torontoTime(value?:string|null) {
  const timestamp=value?Date.parse(value):NaN
  return Number.isFinite(timestamp)?torontoFormatter.format(timestamp):'Unavailable'
}

export function modeledPurchasePerformance(rows:Trade[]) {
  const changes=new Map<string,number>()
  let purchases=0
  for(const row of rows){
    if(row.action!=='Purchase'||row.asset!=='ST'||row.midpoint==null) continue
    const observations=row.dashboardGainDates&&Object.keys(row.dashboardGainDates).length
      ?Object.entries(row.dashboardGainDates).map(([h,date])=>({date,value:row.dashboardGains?.[h]}))
      :Object.entries(row.horizons).map(([,h])=>h)
    let previous=0
    let counted=false
    for(const {date,value} of observations.sort((a,b)=>a.date.localeCompare(b.date))){
      if(value==null) continue
      const marked=row.midpoint*value/100
      changes.set(date,(changes.get(date)??0)+marked-previous)
      previous=marked
      counted=true
    }
    if(counted) purchases++
  }
  let total=0
  const points=[...changes].sort(([a],[b])=>a.localeCompare(b)).map(([date,change])=>{
    total+=change
    return {date,'Estimated net gain':total}
  })
  return {points,total:purchases?total:null,purchases}
}
