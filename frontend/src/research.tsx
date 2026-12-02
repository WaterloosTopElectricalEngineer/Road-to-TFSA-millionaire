import {useMemo,useState} from 'react'
import {ArrowRight, Bookmark, ListFilter, Search, Star} from 'lucide-react'
import {modeledPurchasePerformance,amount,average,currency,days,groups,href,number,percent,recent,sale,summarize,values} from './model'
import type {Snapshot,Stats,Trade} from './model'
import {Action,Change,Chart,Empty,Filing,Metric,Panel,Table,tradeColumns,useStored} from './components'
import type {Column} from './components'
import {activitySeries,colors,delayChart,monthly} from './overview'

const initialFilters={execution:'',post:'',excess:'0',win:'',avgDelay:'',medDelay:'14',monthly:'5',sample:'20',
  latestTrade:'29',latestFiling:'',chamber:'',owner:'',current:false,equity:false,start:'',end:''}
type Filters=typeof initialFilters
const blankFilters:Filters={...initialFilters,excess:'',medDelay:'',monthly:'',sample:'',latestTrade:''}
type MemberRow={trade:Trade;stats:Stats}
const specs:[keyof Filters,string][]=[
  ['execution','Min. execution return (%)'],['post','Min. post-disclosure return (%)'],['excess','Min. 21-session excess (pp)'],
  ['win','Min. 21-session win rate (%)'],['avgDelay','Max. average filing delay'],['medDelay','Max. median filing delay'],
  ['monthly','Min. monthly trades'],['sample','Min. 21-session purchase sample'],['latestTrade','Max. days since execution'],
  ['latestFiling','Max. days since filing']
]
export function Heading({title,description,action}:{title:string;description:string;action?:React.ReactNode}) {
  return <div className="page-title"><div><h1>{title}</h1><p>{description}</p></div>{action}</div>
}
export function Field({label,children}:{label:string;children:React.ReactNode}) {return <label className="field"><span>{label}</span>{children}</label>}
export type Watch={members:string[];stocks:string[]}
export function WatchButton({kind,id,watch,toggle}:{kind:keyof Watch;id:string;watch:Watch;toggle:(kind:keyof Watch,id:string)=>void}) {
  const selected=watch[kind].includes(id)
  return <button className={'button '+(selected?'selected':'')} onClick={()=>toggle(kind,id)} aria-pressed={selected}><Star size={16} fill={selected?'currentColor':'none'}/>{selected?'Watching':'Watch'}</button>
}
export function Screener({data,today,savedName}:{data:Snapshot;today:string;savedName?:string}) {
  const [saved,setSaved]=useStored<Record<string,Filters>>('cs-filters',{})
  const [filters,setFilters]=useState<Filters>(()=>savedName&&saved[savedName]?saved[savedName]:initialFilters)
  const [query,setQuery]=useState('')
  const [advanced,setAdvanced]=useState(Boolean(savedName))
  const [name,setName]=useState('')
  const [message,setMessage]=useState('')
  const start=filters.start||data.filingStart||data.coverage?.[0]||today
  const end=filters.end||today
  const rows=useMemo(()=>{
    const scoped=data.trades.filter(r=>(!filters.start||r.trade>=filters.start)&&r.trade<=end&&(!filters.owner||r.owner===filters.owner)&&(!filters.equity||r.asset==='ST'))
    return [...groups(scoped,r=>r.member).values()].map(trades=>({trade:[...trades].sort((a,b)=>b.filed.localeCompare(a.filed))[0],stats:summarize(trades,today,start,end)}))
  },[data.trades,today,start,end,filters.start,filters.owner,filters.equity])
  const visible=rows.filter(({trade:r,stats:s})=>{
    const match=(setting:string,value:number|null,min:boolean,strict=false)=>setting===''||value!==null&&(min?(strict?value>Number(setting):value>=Number(setting)):value<=Number(setting))
    return (r.name+' '+r.state+' '+(r.party??'')).toLowerCase().includes(query.toLowerCase())&&(!filters.chamber||r.chamber===filters.chamber)
      &&(!filters.current||r.current===true)&&match(filters.execution,s.execution,true)&&match(filters.post,s.post,true)
      &&match(filters.excess,s.excess,true,filters.excess==='0')&&match(filters.win,s.win,true)&&match(filters.avgDelay,s.avgDelay,false)
      &&match(filters.medDelay,s.medDelay,false)&&match(filters.monthly,s.monthly,true)&&match(filters.sample,s.sample,true)
      &&match(filters.latestTrade,s.daysSince,false)&&match(filters.latestFiling,s.latestFiling?days(s.latestFiling,today):null,false)
  })
  const numeric=(id:keyof Stats,label:string,unit?:string):Column<MemberRow>=>({id,label,value:r=>r.stats[id],render:unit?r=><Change value={r.stats[id] as number|null} unit={unit}/>:undefined})
  const columns:Column<MemberRow>[]=[
    {id:'name',label:'Member',value:r=>r.trade.name,render:r=><div className="table-primary"><a href={href('members',r.trade.member)}>{r.trade.name}</a><small>{r.trade.current==null?'Status unavailable':r.trade.current?'Currently serving':'Former member'}</small></div>},
    {id:'party',label:'Party',value:r=>r.trade.party},{id:'state',label:'State',value:r=>r.trade.state},{id:'chamber',label:'Chamber',value:r=>r.trade.chamber},
    numeric('recent','Executed in 30d'),numeric('medDelay','Median delay'),numeric('monthly','Trades / month'),
    numeric('excess','21-session excess',' pp'),numeric('sample','Eligible purchases'),numeric('execution','Since execution','%'),
    numeric('executionExcess','Execution excess',' pp'),numeric('post','Since disclosure','%'),numeric('mean21','21 sessions','%'),
    numeric('mean63','63 sessions','%'),numeric('win','Win rate','%'),numeric('beat','Market-beating rate','%'),
    numeric('avgDelay','Average delay'),numeric('purchases','Purchases in 30d'),numeric('sales','Sales in 30d'),
    numeric('latestTrade','Latest execution'),numeric('latestFiling','Latest filing'),numeric('daysSince','Days since execution')
  ]
  return <>
    <Heading title="Congressional Traders" description="Screen members by execution activity, disclosure speed and historical purchase performance."/>
    <Panel title="Trader screener" description={number(visible.length)+' of '+number(rows.length)+' members in selected coverage'} action={<button className="button" aria-expanded={advanced} onClick={()=>setAdvanced(!advanced)}><ListFilter size={16}/> Filters</button>}>
      <div className="toolbar"><label className="search-field"><Search size={16}/><input aria-label="Search members" placeholder="Search name, party or state" value={query} onChange={e=>setQuery(e.target.value)}/></label><button className="button" onClick={()=>setFilters(initialFilters)}>Default screen</button><button className="button" onClick={()=>setFilters(blankFilters)}>Show all traders</button></div>
      {advanced&&<><div className="fields">{specs.map(([key,label])=><Field key={key} label={label}><input type="number" step="any" value={String(filters[key])} onChange={e=>setFilters({...filters,[key]:e.target.value})}/></Field>)}
        <Field label="Chamber"><select value={filters.chamber} onChange={e=>setFilters({...filters,chamber:e.target.value})}><option value="">All chambers</option><option>House</option><option>Senate</option></select></Field>
        <Field label="Ownership"><select value={filters.owner} onChange={e=>setFilters({...filters,owner:e.target.value})}>{['','Self','Spouse','Dependent','Joint','Trust','Unspecified'].map(x=><option key={x} value={x}>{x||'Any owner'}</option>)}</select></Field>
        <Field label="From execution date"><input type="date" value={filters.start} onChange={e=>setFilters({...filters,start:e.target.value})}/></Field>
        <Field label="To execution date"><input type="date" value={filters.end} onChange={e=>setFilters({...filters,end:e.target.value})}/></Field>
        <label className="check"><input type="checkbox" checked={filters.current} onChange={e=>setFilters({...filters,current:e.target.checked})}/> Currently serving only</label>
        <label className="check"><input type="checkbox" checked={filters.equity} onChange={e=>setFilters({...filters,equity:e.target.checked})}/> Individual stocks only</label>
      </div><form className="toolbar" onSubmit={e=>{e.preventDefault();if(name.trim()){setSaved(Object.fromEntries([...Object.entries(saved),[name.trim(),filters]]));setName('');setMessage('Screen saved to Watchlist.')}}}><input aria-label="Saved screen name" placeholder="Name this screen" value={name} maxLength={60} onChange={e=>setName(e.target.value)}/><button className="button"><Bookmark size={15}/> Save screen</button><span role="status">{message}</span></form></>}
      <Table rows={visible} columns={columns} rowKey={r=>r.trade.member} defaultSort="recent" empty={data.pricing==='Unconfigured'&&filters.sample?'Price history is unconfigured. Choose Show all traders to browse reported activity.':'No members match the selected thresholds.'}/>
    </Panel>
    <p className="footnote">The default screen requires a recent execution, median filing delay ≤14 days, at least five trades per covered month, at least 20 mature purchases and positive 21-session excess. Complete portfolio results and annualized personal returns are unavailable.</p>
  </>
}
export function Feed({data,today}:{data:Snapshot;today:string}) {
  const [query,setQuery]=useState(''),[action,setAction]=useState(''),[window,setWindow]=useState(''),[delay,setDelay]=useState(''),[minimum,setMinimum]=useState(''),[member,setMember]=useState(''),[ticker,setTicker]=useState('')
  const memberOptions=[...new Map(data.trades.map(row=>[row.member,row.name]))].sort((a,b)=>a[1].localeCompare(b[1]))
  const rows=data.trades.filter(row=>{
    const now=Date.now()
    const published=row.publication?.includes('T')?Date.parse(row.publication):NaN
    return [row.name,row.ticker,row.company].join(' ').toLowerCase().includes(query.toLowerCase())&&(!member||member===row.member)
      &&(!ticker||ticker.trim().toUpperCase()===row.ticker)&&(!action||(action==='Sales'?sale(row):row.action==='Purchase'))
      &&(!delay||row.delay<=Number(delay))&&(!minimum||row.low>=Number(minimum))
      &&(!window||(window==='discovered'?now-Date.parse(row.discovered)<86_400_000&&now>=Date.parse(row.discovered):
        window==='published'?now-published<86_400_000&&now>=published:window==='filed'?recent(row.filed,today,7):recent(row.trade,today,30)))
  })
  const columns=tradeColumns()
  columns.splice(columns.length-2,0,{id:'movement',label:'Absolute price movement',value:r=>r.executionReturn==null?null:Math.abs(r.executionReturn),render:r=>r.executionReturn==null?'—':number(Math.abs(r.executionReturn),2)+'%'})
  return <><Heading title="Recent Trades" description="Browse congressional disclosures by execution, filing, or discovery date."/>
    <Panel title="Trade feed" description={number(rows.length)+' matching transactions'}>
      <div className="fields">
        <Field label="Search"><input placeholder="Member, company or symbol" value={query} onChange={e=>setQuery(e.target.value)}/></Field>
        <Field label="Member"><select value={member} onChange={e=>setMember(e.target.value)}><option value="">All members</option>{memberOptions.map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></Field>
        <Field label="Ticker"><input placeholder="Any ticker" value={ticker} onChange={e=>setTicker(e.target.value)}/></Field>
        <Field label="Action"><select value={action} onChange={e=>setAction(e.target.value)}><option value="">All actions</option><option>Purchases</option><option>Sales</option></select></Field>
        <Field label="Time window"><select value={window} onChange={e=>setWindow(e.target.value)}><option value="">All dates</option><option value="published">Published in 24 hours (verified)</option><option value="discovered">Discovered in 24 hours</option><option value="filed">Filed in 7 days</option><option value="execution">Executed in 30 days</option></select></Field>
        <Field label="Max. filing delay"><select value={delay} onChange={e=>setDelay(e.target.value)}><option value="">Any delay</option>{[3,7,14,30].map(d=><option key={d} value={d}>{d} days</option>)}</select></Field>
        <Field label="Minimum reported amount"><input type="number" min="0" placeholder="USD" value={minimum} onChange={e=>setMinimum(e.target.value)}/></Field>
      </div>
      <Table rows={rows} columns={columns} rowKey={r=>r.id} defaultSort="filed"/>
    </Panel></>
}

export function Profile({data,id,today,watch,toggle}:{data:Snapshot;id:string;today:string;watch:Watch;toggle:(kind:keyof Watch,id:string)=>void}) {
  const [query,setQuery]=useState('')
  const trades=data.trades.filter(row=>row.member===id)
  const member=[...trades].sort((a,b)=>b.filed.localeCompare(a.filed))[0]
  if(!member) return <Empty>This member is outside the imported coverage.</Empty>
  const performance=modeledPurchasePerformance(trades)
  const stats=summarize(trades,today,data.filingStart??data.coverage?.[0]??today)
  const volume=(action:(row:Trade)=>boolean)=>trades.filter(action).reduce((sum,row)=>sum+(row.midpoint??0),0)
  const horizonData=[1,5,10,21,42,63,126,252].map(h=>({date:h+'d',Return:average(values(trades.filter(r=>r.action==='Purchase'),r=>r.horizons[h]?.value)),Excess:average(values(trades.filter(r=>r.action==='Purchase'),r=>r.horizons[h]?.excess))}))
  const concentrations=[...groups(trades,r=>r.ticker??r.asset??'Other')].sort((a,b)=>b[1].length-a[1].length).slice(0,10)
  return <><Heading title={member.name} description={[member.party,member.state,member.chamber,member.current===true?'Currently serving':member.current===false?'Former member':'Status unavailable'].filter(Boolean).join(' · ')} action={<WatchButton kind="members" id={id} watch={watch} toggle={toggle}/>}/>
    <div className="metrics"><Metric label="Transactions" value={number(trades.length)} detail={number(stats.recent)+' executed in 30 days'}/><Metric label="Average filing delay" value={number(stats.avgDelay,1)+'d'} detail={number(stats.medDelay,1)+'d median'}/><Metric label="Monthly frequency" value={number(stats.monthly,2)} detail="Based on imported coverage"/><Metric label="Estimated purchases" value={currency(volume(r=>r.action==='Purchase'))}/><Metric label="Estimated sales" value={currency(volume(sale))}/><Metric label="Latest execution" value={stats.latestTrade} detail={'Last filed '+stats.latestFiling}/><Metric label="21-session purchase return" value={<Change value={stats.mean21}/>} detail={stats.sample+' eligible · '+stats.symbols+' symbols'}/><Metric label="21-session excess" value={<Change value={stats.excess} unit=" pp"/>} detail={stats.sample<20?'Small or unavailable sample':'Versus SPY'}/></div>
    <Panel title="Estimated net gain over time" description="Cumulative USD gain or loss on price-covered purchases. Each purchase is sized at its reported dollar midpoint and marked at available return checkpoints. Sales, fees and undisclosed holdings are excluded.">
      {performance.purchases?<><div className="panel-text"><strong className={performance.total!>=0?'positive':'negative'}>{currency(performance.total,2)}</strong> · {number(performance.purchases)} purchases · {performance.points[0].date} to {performance.points.at(-1)?.date}</div><Chart data={performance.points} series={[{key:'Estimated net gain',color:colors.green,kind:'line'}]} format={value=>currency(value)}/></>:<Empty>No purchases have both a reported amount midpoint and supported price history.</Empty>}
    </Panel>
    <div className="dashboard-grid equal">
      <Panel title="Monthly activity"><Chart data={monthly(trades)} series={activitySeries}/></Panel>
      <Panel title="Filing delay distribution"><Chart data={delayChart(trades)} series={[{key:'Filings',color:colors.blue}]}/></Panel>
      <Panel title="Fixed-horizon purchase returns" description={'Median '+percent(stats.median21)+' · Standard deviation '+percent(stats.deviation)+' · 21-session win rate '+percent(stats.win)}><Chart data={stats.sample||horizonData.some(row=>row.Return!==null)?horizonData:[]} series={[{key:'Return',color:colors.green},{key:'Excess',color:colors.violet}]}/></Panel>
      <Panel title="Trading concentration"><Chart data={concentrations.map(([date,rows])=>({date,Transactions:rows.length}))} series={[{key:'Transactions',color:colors.violet}]}/></Panel>
      <Panel title="Ownership"><Chart data={[...groups(trades,r=>r.owner)].map(([date,rows])=>({date,Transactions:rows.length}))} series={[{key:'Transactions',color:colors.blue}]}/></Panel>
      <Panel title="Transaction mix"><Chart data={[...groups(trades,r=>r.action)].map(([date,rows])=>({date,Transactions:rows.length}))} series={[{key:'Transactions',color:colors.green}]}/></Panel>
    </div>
    <Panel title="Transaction history" action={<input aria-label="Search transaction history" placeholder="Search transactions" value={query} onChange={e=>setQuery(e.target.value)}/>}><Table rows={trades.filter(r=>[r.ticker,r.company,r.action,r.owner].join(' ').toLowerCase().includes(query.toLowerCase()))} columns={tradeColumns()} rowKey={r=>r.id} defaultSort="filed"/></Panel>
  </>
}
export function Stock({data,id,today,watch,toggle}:{data:Snapshot;id?:string;today:string;watch:Watch;toggle:(kind:keyof Watch,id:string)=>void}) {
  const [query,setQuery]=useState(''), [marker,setMarker]=useState('trade')
  const listed=[...groups(data.trades.filter(r=>r.ticker),r=>r.ticker!)].map(([ticker,trades])=>({ticker,trades,company:trades[0].company}))
  if(!id) return <><Heading title="Stock Intelligence" description="Explore purchase and sale activity for stocks in the disclosure dataset."/><Panel title="Covered symbols" action={<input aria-label="Search stocks" placeholder="Ticker or company" value={query} onChange={e=>setQuery(e.target.value)}/>}><Table rows={listed.filter(r=>(r.ticker+' '+r.company).toLowerCase().includes(query.toLowerCase()))} rowKey={r=>r.ticker} defaultSort="trades" columns={[{id:'ticker',label:'Ticker',value:r=>r.ticker,render:r=><a href={href('stocks',r.ticker)}>{r.ticker}</a>},{id:'name',label:'Company',value:r=>r.company},{id:'trades',label:'Transactions',value:r=>r.trades.length}]}/></Panel></>
  const ticker=id.toUpperCase()
  const info=listed.find(row=>row.ticker===ticker)
  if(!info) return <Empty>This stock is outside the imported coverage.</Empty>
  const trades=info.trades, buys=trades.filter(r=>r.action==='Purchase'), sells=trades.filter(sale), bars=data.prices[ticker]??{}
  const series=Object.entries(bars).sort(([a],[b])=>a.localeCompare(b)).map(([date,b])=>({date,Price:b[1]}))
  const markers=trades.filter(r=>r.action==='Purchase'||sale(r)).flatMap(r=>{
    const date=marker==='trade'?r.trade:r.publication?.slice(0,10)
    return date&&bars[date]?[{x:date,y:bars[date][1],buy:r.action==='Purchase'}]:[]
  })
  const total=(rows:Trade[])=>{const low=rows.reduce((sum,r)=>sum+r.low,0), highs=rows.map(r=>r.high);return currency(low)+' – '+(highs.every(x=>x!==null)?currency(highs.reduce<number>((s,x)=>s+(x??0),0)):'open-ended')}
  const active=trades.filter(r=>recent(r.trade,today,30))
  const ordered=[...buys].sort((a,b)=>a.trade.localeCompare(b.trade))
  const clusters=ordered.map((r,i)=>{
    const matches=ordered.slice(i).filter(x=>days(r.trade,x.trade)<7)
    return {date:r.trade,count:new Set(matches.map(x=>x.member)).size}
  }).filter(r=>r.count>=2)
  const latest=series.at(-1)
  return <><Heading title={ticker} description={info.company} action={<WatchButton kind="stocks" id={ticker} watch={watch} toggle={toggle}/>}/>
    <div className="metrics"><Metric label="Latest daily close" value={currency(latest?.Price,2)} detail={latest?.date??'Price history unconfigured'}/><Metric label="Purchasing members" value={new Set(buys.map(r=>r.member)).size}/><Metric label="Selling members" value={new Set(sells.map(r=>r.member)).size}/><Metric label="30-day net transaction count" value={active.filter(r=>r.action==='Purchase').length-active.filter(sale).length}/><Metric label="Purchase amount range" value={total(buys)}/><Metric label="Sale amount range" value={total(sells)}/><Metric label="21-session return after buys" value={<Change value={average(values(buys,r=>r.horizons['21']?.value))}/>}/><Metric label="21-session return after sales" value={<Change value={average(values(sells,r=>r.horizons['21']?.value))}/>} detail="Underlying stock movement"/></div>
    <Panel title="Stock price and filing activity" description="Green marks purchases and coral marks sales on matched market sessions." action={<select aria-label="Price marker date" value={marker} onChange={e=>setMarker(e.target.value)}><option value="trade">Execution dates</option><option value="publication">Verified publication dates</option></select>}><Chart data={series} series={[{key:'Price',color:colors.blue,kind:'line'}]} markers={markers} format={value=>currency(value)}/></Panel>
    <Panel title="Multiple-member purchase windows" description="Distinct members purchasing the same symbol within seven calendar days."><Table rows={[...new Map(clusters.map(x=>[x.date,x])).values()]} columns={[{id:'date',label:'Window begins',value:r=>r.date},{id:'count',label:'Members',value:r=>r.count}]} rowKey={r=>r.date} defaultSort="date" empty="No overlapping purchase windows in the imported coverage."/></Panel>
    <Panel title="Stock disclosures"><Table rows={trades} columns={tradeColumns()} rowKey={r=>r.id} defaultSort="filed"/></Panel></>
}
export function TradeDetail({rows,id}:{rows:Trade[];id:string}) {
  const row=rows.find(r=>r.id===id)
  if(!row) return <Empty>Transaction unavailable in the current snapshot.</Empty>
  const details=[['Executed',row.trade],['Official filing',row.filed],['Public publication',row.publication??'Unavailable'],
    ['First discovered',row.discovered],['Reporting delay',row.delay+' calendar days'],['Actual public delay',row.publicDelay??'Unavailable'],
    ['Model availability date',row.available],['Model entry session',row.entry??'Unavailable'],['Reported amount',amount(row)],
    ['Estimated midpoint',currency(row.midpoint)],['Owner',row.owner],['Asset code',row.asset??'Unavailable'],['Provider',row.source],['Retrieved',row.retrieved],
    ['Filing status',row.amendment],['Execution close',currency(row.executionPrice,2)],['Post-disclosure entry open',currency(row.entryPrice,2)],
    ['Latest adjusted close',currency(row.latestPrice,2)],['Latest price date',row.priceDate??'Unavailable'],
    ['Since execution',percent(row.executionReturn)],['Execution excess',percent(row.executionExcess,' pp')],
    ['Post-disclosure return',percent(row.post)],['Post-disclosure excess',percent(row.excess,' pp')]]
  return <><Heading title={row.ticker??row.company} description={row.company+' · '+row.name} action={<Filing row={row}/>}/>
    <Panel title="Transaction details" action={<Action action={row.action}/>}><dl className="details">{details.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl></Panel>
    <Panel title="Fixed-horizon post-disclosure returns"><Table rows={Object.entries(row.horizons).map(([h,detail])=>({h:Number(h),...detail}))} rowKey={r=>String(r.h)} defaultSort="h" columns={[{id:'h',label:'Trading sessions',value:r=>r.h},{id:'date',label:'Observation date',value:r=>r.date},{id:'value',label:'Stock return',value:r=>r.value,render:r=><Change value={r.value}/>},{id:'excess',label:'SPY excess',value:r=>r.excess,render:r=><Change value={r.excess} unit=" pp"/>}]} empty="No mature, price-supported horizons."/></Panel></>
}
export function Watchlist({data,watch,toggle}:{data:Snapshot;watch:Watch;toggle:(kind:keyof Watch,id:string)=>void}) {
  const [saved,setSaved]=useStored<Record<string,Filters>>('cs-filters',{})
  return <><Heading title="Watchlist" description="Monitored members, stocks and saved screens on this browser."/>
    <div className="dashboard-grid equal">{(['members','stocks'] as const).map(kind=><Panel key={kind} title={kind==='members'?'Members':'Stocks'}>{watch[kind].length?<div className="watch-rows">{watch[kind].map(id=><div key={id}><a href={href(kind,id)}>{kind==='stocks'?id:data.trades.find(r=>r.member===id)?.name??id} <ArrowRight size={14}/></a><button className="button" onClick={()=>toggle(kind,id)}>Remove</button></div>)}</div>:<Empty>Use the Watch button on a profile to add an item.</Empty>}</Panel>)}</div>
    <Panel title="Saved screens">{Object.keys(saved).length?<div className="watch-rows">{Object.keys(saved).map(name=><div key={name}><a href={href('screener',name)}>{name} <ArrowRight size={14}/></a><button className="button" onClick={()=>setSaved(Object.fromEntries(Object.entries(saved).filter(([key])=>key!==name)))}>Remove</button></div>)}</div>:<Empty>Save an advanced filter configuration from Congressional Traders.</Empty>}</Panel></>
}
