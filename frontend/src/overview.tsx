import {useMemo,useState} from 'react'
import {Activity, ArrowRight, CalendarDays, ChartNoAxesCombined, Clock3, Layers3, Radio, TrendingUp, Users} from 'lucide-react'
import {average,currency,days,groups,href,number,recent,sale,values} from './model'
import type {Snapshot,Trade} from './model'
import {simulate,standardStrategy} from './backtest'
import {Change,Chart,Empty,Metric,Panel,Table,tradeColumns} from './components'

import type {Column} from './components'

const green='#44d7aa', coral='#ef8291', violet='#9484ff'
export const colors={green,coral,violet,blue:'#66a8fa'}
export function monthly(rows:Trade[]) {
  return [...groups(rows,r=>r.trade.slice(0,7))].sort(([a],[b])=>a.localeCompare(b)).map(([date,trades])=>({
    date,Purchases:trades.filter(row=>row.action==='Purchase').length,Sales:trades.filter(sale).length,
    'Buy volume':estimatedVolume(trades.filter(purchase)), 'Sell volume':estimatedVolume(trades.filter(sale))
  }))
}
export function delayChart(rows:Trade[]) {
  return [[0,3],[4,7],[8,14],[15,30],[31,45],[46,Infinity]].map(([min,max])=>({
    date:max===Infinity?'46+':min+'–'+max,Filings:rows.filter(row=>row.delay>=min&&row.delay<=max).length
  }))
}
export const activitySeries=[{key:'Purchases',color:green},{key:'Sales',color:coral}]
export function Status({data}:{data:Snapshot}) {
  const stale=(data.updated!==null&&Date.now()-Date.parse(data.updated)>3*3_600_000)||Boolean(data.sourceChecked&&Date.now()-Date.parse(data.sourceChecked)>48*3_600_000)
  return <div className={'status '+(data.status!=='ok'||stale?'attention':'')}><i/>{data.status==='ok'?(stale?'Snapshot stale':'Data source connected'):data.status==='partial'?'Partial coverage':data.status==='failed'?'Update failed':'Source unconfigured'}</div>
}
const purchase=(row:Trade)=>row.action==='Purchase'

function estimatedVolume(rows:Trade[]) {
  const amounts=values(rows,row=>row.midpoint)
  return amounts.length?amounts.reduce((sum,value)=>sum+value,0):rows.length?null:0
}

function twoMonthsBefore(today:string) {
  const date=new Date(today+'T00:00:00Z')
  const day=date.getUTCDate()
  date.setUTCDate(1)
  date.setUTCMonth(date.getUTCMonth()-2)
  const lastDay=new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,0)).getUTCDate()
  date.setUTCDate(Math.min(day,lastDay))
  return date.toISOString().slice(0,10)
}

function memberActivity(rows:Trade[],today:string,filingEstimates:boolean) {
  const buys=rows.filter(row=>purchase(row)&&row.asset==='ST')
  const gain=(sessions:number)=>average(values(buys,row=>filingEstimates
    ?row.dashboardGains?.[sessions]:row.horizons[sessions]?.value))
  const periods=filingEstimates?[252,231,210,189,168,147,126,105,84,63]:[252,126,63]
  const longest=periods.map(sessions=>({months:sessions/21,value:gain(sessions)})).find(period=>period.value!==null)
  return {
    twoMonthGain:gain(42),
    longest,
    monthTrades:rows.filter(row=>row.trade.startsWith(today.slice(0,7))&&row.trade<=today).length
  }
}
type MemberActivity=ReturnType<typeof memberActivity>
function activityColumns<T>(activity:(row:T)=>MemberActivity|undefined):Column<T>[] {
  return [
    {id:'twoMonthGain',label:'2-month gain',value:row=>activity(row)?.twoMonthGain??null,render:row=><Change value={activity(row)?.twoMonthGain}/>},
    {id:'longestGain',label:'Longest gain',value:row=>activity(row)?.longest?.value??null,render:row=>{
      const period=activity(row)?.longest
      return <><Change value={period?.value}/>{period&&<small> · {period.months===12?'1 year':period.months+' months'}</small>}</>
    }},
    {id:'monthTrades',label:'Trades this month',value:row=>activity(row)?.monthTrades??null}
  ]
}
const gainMethod='Gains average purchase returns at 42 trading sessions and the longest completed period up to 252 sessions after disclosure. Trades this month counts executions in the current calendar month.'

function StockRanking({rows,title}:{rows:Trade[];title:string}) {
  const stocks=[...groups(rows.filter(row=>row.ticker&&row.asset==='ST'),row=>row.ticker!).entries()]
    .map(([ticker,items])=>({ticker,count:items.length,volume:estimatedVolume(items)}))
  return <Panel title={title} description="Last two months by execution date · estimated USD volume">
    <Table rows={stocks} rowKey={row=>row.ticker} defaultSort="count" limit={6} columns={[
      {id:'ticker',label:'Ticker',value:row=>row.ticker,render:row=><a href={href('stocks',row.ticker)}>{row.ticker}</a>},
      {id:'count',label:'Trades',value:row=>row.count},
      {id:'volume',label:'Estimated total',value:row=>row.volume,render:row=>currency(row.volume)}
    ]}/>
  </Panel>
}
export function Overview({data,today}:{data:Snapshot;today:string}) {
  const [period,setPeriod]=useState('All')
  const strategy=useMemo(()=>{
    if(data.mode!=='observed'||!data.prices.SPY||Object.keys(data.prices.SPY).length<2) return null
    try{return simulate(data,standardStrategy(data,today))}catch{return null}
  },[data,today])
  const trades=data.trades, active=trades.filter(row=>recent(row.trade,today,30))
  const newPublic=trades.filter(row=>row.publication&&row.publication.includes('T')&&Date.now()-Date.parse(row.publication)>=0&&Date.now()-Date.parse(row.publication)<86_400_000)
  const knownPublication=trades.some(row=>row.publication)
  const filed=trades.filter(row=>recent(row.filed,today,7))
  const purchases=trades.filter(purchase), sales=trades.filter(sale)
  const cutoff=twoMonthsBefore(today)
  const inStockWindow=(row:Trade)=>row.trade>=cutoff&&row.trade<=today
  const marketPricing=data.dashboardPricing
  const members=[...groups(trades,row=>row.member)].map(([id,rows])=>({id,name:rows[0].name,total:rows.length,activity:memberActivity(rows,today,Boolean(marketPricing))}))
  const stats=new Map(members.map(member=>[member.id,member.activity]))
  const compact=tradeColumns(false).filter(column=>column.id!=='action')
  const filingColumns=[...compact.slice(0,2),...activityColumns<Trade>(row=>stats.get(row.member)),...compact.slice(2)]
  const gainDescription=marketPricing?'Estimated gains over 42 sessions and the longest completed period per member, up to 252 sessions from the next market open after publication, using the filing date when publication is unknown. Trades this month counts executions in the current calendar month.':gainMethod
  const priceNote=marketPricing?' A dash means there are no completed, price-supported returns.':!data.prices.SPY?' Historical stock prices are unavailable (—).':' A dash means there are no completed, price-supported returns.'
  const series=monthly(trades.filter(row=>period==='All'||days(row.trade,today)<Number(period)))
  return <>
    <div className="page-title"><div><div className="eyebrow"><Radio size={13}/> CONGRESSIONAL MARKET INTELLIGENCE</div><h1>Market Overview</h1><p>Track disclosed trades, filing speed and market performance across Congress.</p></div><Status data={data}/></div>
    {data.error&&<div className="notice">{data.error}</div>}
    {!data.updated&&<div className="notice">No production snapshot loaded. Run the filing import to populate this workspace.</div>}
    {marketPricing&&<p className="footnote">Gain estimates use <a href="https://marketparquet.com/">MarketParquet</a> prices ({marketPricing.start} to {marketPricing.end}).</p>}
    <div className="metrics dashboard-metrics">
      <Metric label="Members tracked" value={number(new Set(trades.map(r=>r.member)).size)} detail={[...new Set(trades.map(r=>r.chamber))].sort().join(" and ") || "Awaiting imported filings"} icon={<Users size={16}/>}/>
      <Metric label="Active members" value={number(new Set(active.map(r=>r.member)).size)} detail="Executed in the last 30 days" icon={<Activity size={16}/>}/>
      <Metric label="Total transactions" value={number(trades.length)} detail={number(active.length)+' executed in 30 days'} icon={<Layers3 size={16}/>}/>
      <Metric label="Estimated buy volume" value={trades.length?currency(estimatedVolume(purchases)):'—'} detail="Reported purchase range midpoints" icon={<ChartNoAxesCombined size={16}/>}/>
      <Metric label="Estimated sell volume" value={trades.length?currency(estimatedVolume(sales)):'—'} detail="Reported sale range midpoints" icon={<ChartNoAxesCombined size={16}/>}/>
      <Metric label="Average filing delay" value={trades.length?number(average(trades.map(r=>r.delay)),1)+'d':'—'} detail="Execution → official filing" icon={<Clock3 size={16}/>}/>
      <Metric label="Public in 24 hours" value={trades.some(r=>r.publication?.includes('T'))?number(newPublic.length):'—'} detail="Verified publication timestamps" icon={<Radio size={16}/>}/>
      <Metric label="Purchases filed" value={number(filed.filter(r=>r.action==='Purchase').length)} detail={knownPublication?'Official filings · last 7 days':'Last 7 days by filing date'} icon={<TrendingUp size={16}/>}/>
      <Metric label="Sales filed" value={number(filed.filter(sale).length)} detail="Last 7 days by filing date" icon={<CalendarDays size={16}/>}/>
    </div>
    <Panel title="Congressional activity" description="Monthly purchases and sales by execution date" action={<div className="segments">{[['90','90D'],['180','6M'],['365','1Y'],['All','All']].map(([value,label])=><button key={value} className={period===value?'selected':''} onClick={()=>setPeriod(value)}>{label}</button>)}</div>}><Chart data={series} series={activitySeries}/></Panel>
    <div className="dashboard-grid equal">
      <StockRanking title="Most purchased stocks" rows={purchases.filter(inStockWindow)}/>
      <StockRanking title="Most sold stocks" rows={sales.filter(inStockWindow)}/>
    </div>
    <Panel title="Recent purchase filings" description={gainDescription+priceNote} action={<a className="button" href={href('feed')}>View trade feed <ArrowRight size={15}/></a>}><Table rows={purchases} columns={filingColumns} rowKey={r=>r.id} limit={7} defaultSort="filed"/></Panel>
    <Panel title="Recent sale filings" description={gainDescription+priceNote}><Table rows={sales} columns={filingColumns} rowKey={r=>r.id} limit={7} defaultSort="filed"/></Panel>
    <div className="dashboard-grid equal">
      <Panel title="Estimated monthly volume" description="Reported purchase and sale range midpoints by execution month"><Chart data={series} series={[{key:'Buy volume',color:green},{key:'Sell volume',color:coral}]} format={v=>v>=1e6?'$'+number(v/1e6,1)+'M':v>=1000?'$'+number(v/1000)+'K':currency(v)}/></Panel>
      <Panel title="Filing speed" description="Calendar days between execution and official filing"><Chart data={trades.length?delayChart(trades):[]} series={[{key:'Filings',color:colors.blue}]}/></Panel>
      <Panel title="Most active members" description={gainDescription+priceNote}>
        <Table rows={members} rowKey={member=>member.id} defaultSort="total" limit={6} columns={[
          {id:'member',label:'Member',value:member=>member.name,render:member=><a href={href('members',member.id)}>{member.name}</a>},
          ...activityColumns<(typeof members)[number]>(member=>member.activity),
          {id:'total',label:'Total trades',value:member=>member.total}
         ]}/>
      </Panel>
      <Panel title="Strategy performance" description="Default strategy · 7-day signal limit · 21-session hold" action={<a className="button" href={href('backtest')}>Backtester <ArrowRight size={15}/></a>}>{strategy?<Chart data={strategy.curve} series={[{key:'Strategy',color:green,kind:'line'},{key:'Benchmark',color:violet,kind:'line'}]} format={value=>currency(value)}/>:<Empty>Adjusted price history and observed availability are required to compare strategies.</Empty>}</Panel>
    </div>
  </>
}
