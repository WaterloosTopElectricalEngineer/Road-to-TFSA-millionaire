import {useMemo,useState} from 'react'
import {Activity, ArrowRight, CalendarDays, ChartNoAxesCombined, Clock3, Layers3, Radio, TrendingUp, Users} from 'lucide-react'
import {average,currency,days,groups,href,number,recent,sale} from './model'
import type {Snapshot,Trade} from './model'
import {simulate,standardStrategy} from './backtest'
import {Chart,Empty,Metric,Panel,Table,tradeColumns} from './components'

const green='#44d7aa', coral='#ef8291', violet='#9484ff'
export const colors={green,coral,violet,blue:'#66a8fa'}
export function monthly(rows:Trade[]) {
  return [...groups(rows,r=>r.trade.slice(0,7))].sort(([a],[b])=>a.localeCompare(b)).map(([date,trades])=>({
    date,Purchases:trades.filter(row=>row.action==='Purchase').length,Sales:trades.filter(sale).length,
    Volume:trades.reduce((sum,row)=>sum+(row.midpoint??0),0)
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
function Ranking({rows,kind}:{rows:Trade[];kind:'stocks'|'members';}) {
  const rank=[...groups(rows,r=>kind==='stocks'?r.ticker??'':r.member)].filter(([id])=>id).sort((a,b)=>b[1].length-a[1].length||a[0].localeCompare(b[0])).slice(0,6)
  if(!rank.length) return <Empty>No matching transactions.</Empty>
  return <div className="ranking">{rank.map(([id,trades])=><a href={href(kind,id)} key={id}><span className="rank-icon">{(kind==='stocks'?id:trades[0].name.split(' ').map(n=>n[0]).join('')).slice(0,4)}</span><span className="rank-name"><strong>{kind==='stocks'?id:trades[0].name}</strong><small>{kind==='stocks'?trades[0].company:trades[0].chamber+' · '+trades[0].state}</small></span><span className="rank-count">{number(trades.length)}<small>trades</small></span></a>)}</div>
}
export function Overview({data,today}:{data:Snapshot;today:string}) {
  const [period,setPeriod]=useState('All')
  const [type,setType]=useState('Purchases')
  const strategy=useMemo(()=>{
    if(data.mode!=='observed'||!data.prices.SPY||Object.keys(data.prices.SPY).length<2) return null
    try{return simulate(data,standardStrategy(data,today))}catch{return null}
  },[data,today])
  const trades=data.trades, active=trades.filter(row=>recent(row.trade,today,30))
  const newPublic=trades.filter(row=>row.publication&&row.publication.includes('T')&&Date.now()-Date.parse(row.publication)>=0&&Date.now()-Date.parse(row.publication)<86_400_000)
  const knownPublication=trades.some(row=>row.publication)
  const filed=trades.filter(row=>recent(row.filed,today,7))
  const totals=trades.reduce((sum,row)=>sum+(row.midpoint??0),0)
  const series=monthly(trades.filter(row=>period==='All'||days(row.trade,today)<Number(period)))
  return <>
    <div className="page-title"><div><div className="eyebrow"><Radio size={13}/> CONGRESSIONAL MARKET INTELLIGENCE</div><h1>Market Overview</h1><p>Track disclosed trades, filing speed and market performance across Congress.</p></div><Status data={data}/></div>
    {data.error&&<div className="notice">{data.error}</div>}
    {!data.updated&&<div className="notice">No production snapshot loaded. Run the filing import to populate this workspace.</div>}
    <div className="metrics dashboard-metrics">
      <Metric label="Members tracked" value={number(new Set(trades.map(r=>r.member)).size)} detail={[...new Set(trades.map(r=>r.chamber))].sort().join(" and ") || "Awaiting imported filings"} icon={<Users size={16}/>}/>
      <Metric label="Active members" value={number(new Set(active.map(r=>r.member)).size)} detail="Executed in the last 30 days" icon={<Activity size={16}/>}/>
      <Metric label="Total transactions" value={number(trades.length)} detail={number(active.length)+' executed in 30 days'} icon={<Layers3 size={16}/>}/>
      <Metric label="Estimated volume" value={trades.length?currency(totals):'—'} detail="Sum of reported range midpoints" icon={<ChartNoAxesCombined size={16}/>}/>
      <Metric label="Average filing delay" value={trades.length?number(average(trades.map(r=>r.delay)),1)+'d':'—'} detail="Execution → official filing" icon={<Clock3 size={16}/>}/>
      <Metric label="Public in 24 hours" value={trades.some(r=>r.publication?.includes('T'))?number(newPublic.length):'—'} detail="Verified publication timestamps" icon={<Radio size={16}/>}/>
      <Metric label="Purchases filed" value={number(filed.filter(r=>r.action==='Purchase').length)} detail={knownPublication?'Official filings · last 7 days':'Last 7 days by filing date'} icon={<TrendingUp size={16}/>}/>
      <Metric label="Sales filed" value={number(filed.filter(sale).length)} detail="Last 7 days by filing date" icon={<CalendarDays size={16}/>}/>
    </div>
    <div className="dashboard-grid">
      <Panel title="Congressional activity" description="Monthly purchases and sales by execution date" action={<div className="segments">{[['90','90D'],['180','6M'],['365','1Y'],['All','All']].map(([value,label])=><button key={value} className={period===value?'selected':''} onClick={()=>setPeriod(value)}>{label}</button>)}</div>}><Chart data={series} series={activitySeries}/></Panel>
      <Panel title="Most traded stocks" description="Frequency across imported filings" action={<select aria-label="Stock ranking action" value={type} onChange={e=>setType(e.target.value)}><option>Purchases</option><option>Sales</option></select>}><Ranking rows={trades.filter(r=>type==='Sales'?sale(r):r.action==='Purchase')} kind="stocks"/></Panel>
    </div>
    <Panel title="Recent filings" description="Official filing dates and original transaction dates" action={<a className="button" href={href('feed')}>View trade feed <ArrowRight size={15}/></a>}><Table rows={trades} columns={tradeColumns(false)} rowKey={r=>r.id} limit={7} defaultSort="filed"/></Panel>
    <div className="dashboard-grid equal">
      <Panel title="Estimated monthly volume" description="Reported transaction-range midpoints by execution month"><Chart data={series} series={[{key:'Volume',color:violet}]} format={v=>v>=1e6?'$'+number(v/1e6,1)+'M':v>=1000?'$'+number(v/1000)+'K':currency(v)}/></Panel>
      <Panel title="Filing speed" description="Calendar days between execution and official filing"><Chart data={trades.length?delayChart(trades):[]} series={[{key:'Filings',color:colors.blue}]}/></Panel>
      <Panel title="Most active members"><Ranking rows={trades} kind="members"/></Panel>
      <Panel title="Strategy performance" description="Default strategy · 7-day signal limit · 21-session hold" action={<a className="button" href={href('backtest')}>Backtester <ArrowRight size={15}/></a>}>{strategy?<Chart data={strategy.curve} series={[{key:'Strategy',color:green,kind:'line'},{key:'Benchmark',color:violet,kind:'line'}]} format={value=>currency(value)}/>:<Empty>Adjusted price history and observed availability are required to compare strategies.</Empty>}</Panel>
    </div>
  </>
}
