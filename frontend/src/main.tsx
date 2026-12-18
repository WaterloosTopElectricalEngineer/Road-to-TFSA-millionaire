import {useEffect,useMemo,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {Activity, BookOpen, BriefcaseBusiness, ChartNoAxesCombined, ChevronRight, CircleHelp, FlaskConical, LayoutDashboard, Menu, Pill, FileText, Radio, Search, Settings, Star, Trophy, Users, X} from 'lucide-react'
import {torontoTime,empty,href,number} from './model'
import type {Snapshot} from './model'
import {Empty,Panel,useStored} from './components'
import {Overview,Status} from './overview'
import {Backtester} from './strategy'
import {Feed,Heading,Profile,Screener,Stock,TradeDetail,Watchlist} from './research'
import type {Watch} from './research'
import {Contracts} from './contracts'
import {MarketEvents} from './market-events'
import {UltimatePicks} from './picks'
import './style.css'

const nav=[
  ['overview','Overview',LayoutDashboard],['picks','The Ultimate Picks',Trophy],['contracts','Government Contracts',BriefcaseBusiness],
  ['fda','FDA Approvals',Pill],['form4','SEC Form 4',FileText],
  ['screener','Congressional Traders',Users],['feed','Recent Trades',Radio],
  ['stocks','Stock Intelligence',ChartNoAxesCombined],['backtest','Backtester',FlaskConical],['watchlist','Watchlist',Star],
  ['settings','Settings',Settings],['methodology','Methodology & Sources',BookOpen]
] as const
function locationRoute() {
  const [page='overview',raw='']=window.location.hash.replace(/^#\/?/,'').split('/')
  try{return {page:page||'overview',id:decodeURIComponent(raw)}}catch{return {page:'overview',id:''}}
}
function Methodology({data}:{data:Snapshot}) {
  return <><Heading title="Methodology & Sources" description="How Road to TFSA Millionaire collects disclosures and measures trading activity."/>
    <div className="dashboard-grid equal">
      <Panel title="Congressional disclosures"><div className="copy"><p>The audited congressional-disclosures mirror covers both chambers. The alternative House feed reads the House Clerk’s annual index and electronic reports. Transactions link to the original official record and show the first time this instance collected the trade.</p><p>Reported amounts are ranges. Volume uses their midpoints and omits open-ended ranges. Coverage depends on available extracts and configured filing years. The official House adapter excludes image-only filings.</p><a href="https://disclosures-clerk.house.gov/FinancialDisclosure" target="_blank" rel="noreferrer">House Clerk financial disclosures</a><br/><a href="https://huggingface.co/datasets/austin-starks/congressional-stock-trades" target="_blank" rel="noreferrer">Audited House and Senate dataset</a></div></Panel>
      <Panel title="Availability and entry"><div className="copy"><p>Verified publication dates take precedence when present. The observed mode uses first discovery when publication is unknown. Historical imports discovered in one batch become observable to this model on that discovery date.</p><p>The filing-date research mode uses official filing dates as an approximation and can overstate what a historical follower knew. This snapshot uses {data.mode==='filing'?'filing-date proxy':'first observed availability'} mode. Entry uses the next session’s adjusted open after the availability date.</p></div></Panel>
      <Panel title="Performance estimates"><div className="copy"><p>Execution returns use the transaction-day close and the last observed close. Post-disclosure returns use next-session open and last observed close. Excess returns subtract SPY’s return over identical endpoints. Fixed horizons end at the close 1, 5, 10, 21, 42, 63, 126 or 252 benchmark sessions after entry.</p><p>Immature trades and exact endpoints with missing prices are excluded. The default screen looks at 21-session common-stock purchases. Sales show subsequent asset movement. Monthly frequency uses the observed calendar span and includes inactive months.</p></div></Panel>
      <Panel title="Price coverage and constraints"><div className="copy"><p>An authorized split-adjusted daily CSV or Alpaca IEX daily bars can supply stock prices and SPY. Daily bars can be missing or differ from a consolidated market feed. Dividends, ticker changes, reused symbols, delistings and unknown opening holdings can limit performance estimates.</p><p>Historical simulations use fractional shares, calendar-day signal availability, a SPY session calendar and explicit trading costs. Frequency and performance gates use only prior modeled information. Concentration and correlated purchases reduce the independence of observations.</p><a href="https://docs.alpaca.markets/us/docs/about-market-data-api" target="_blank" rel="noreferrer">Alpaca Market Data documentation</a></div></Panel>
      <Panel title="Research boundaries"><div className="copy"><p>Disclosures describe reportable transactions. They provide incomplete information about holdings and cash balances. Published return metrics describe asset performance and simulations. Trade clusters describe timing and cannot establish coordination or misconduct.</p><p>For research only. Investing involves risk and simulated results cannot predict future returns. Trade profitability can differ from these estimates.</p><a href="https://uscode.house.gov/us/usc/t5/s13107/" target="_blank" rel="noreferrer">Public disclosure use restrictions</a></div></Panel>
    </div></>
}
function SettingsPage({data,reload}:{data:Snapshot;reload:()=>void}) {
  const rows=[['Filing provider',data.provider??'Unconfigured'],['Provider status',data.status],['Last successful update',torontoTime(data.updated)],
    ['Latest attempted update',torontoTime(data.attempted)],['Transaction coverage',data.coverage?.join(' to ')??'Unavailable'],
    ['Selected filing years',data.years?.join(', ')??'Unavailable'],['Source snapshot published',torontoTime(data.sourceGenerated)],['Source last checked',torontoTime(data.sourceChecked)],['Import limit',data.limit?number(data.limit)+' newest reports':'All reports in selected indexes'],
    ['Reports for review / no eligible rows',number(data.reviewed)],['Failed requests or decodes',number(data.failed)],
    ['Pricing adapter',data.pricing??'Unconfigured'],['Most recent SPY price date',data.pricingDate??'Unavailable'],
    ['Modeled availability',data.mode??'Unavailable']]
  return <><Heading title="Settings" description="Inspect data coverage and update status." action={<Status data={data}/>}/>
    <Panel title="Data health" action={<button className="button" onClick={reload}>Reload snapshot</button>}><dl className="details">{rows.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>{data.error&&<p className="panel-text">{data.error}</p>}</Panel>
    <Panel title="Updates and alerts"><div className="copy"><p>Automation and Discord alerts are configured in the repository. Browser watchlists and saved filters are stored locally on this device. GitHub scheduling and source availability determine refresh timing.</p><a href={href('methodology')}>Read the methodology <ChevronRight size={14}/></a></div></Panel></>
}
function App() {
  const [route,setRoute]=useState(locationRoute),[data,setData]=useState<Snapshot>(empty),[loading,setLoading]=useState(true)
  const [mobile,setMobile]=useState(false),[query,setQuery]=useState(''),[searchOpen,setSearchOpen]=useState(false),[cursor,setCursor]=useState(-1)
  const [watch,setWatch]=useStored<Watch>('cs-watch',{members:[],stocks:[]})
  async function load() {
    setLoading(true)
    try{
      const suffix=import.meta.env.PROD?'snapshot.json.gz':'snapshot.json'
      const response=await fetch(import.meta.env.BASE_URL+'data/'+suffix,{cache:'no-cache'})
      if(!response.ok) throw Error('unavailable')
      const body=await response.arrayBuffer()
      const signature=new Uint8Array(body,0,Math.min(2,body.byteLength))
      const payload=new Response(body)
      const decoded=signature[0]===31&&signature[1]===139
        ? new Response(payload.body!.pipeThrough(new DecompressionStream('gzip')))
        : payload
      const value=await decoded.json() as Snapshot
      if(!Array.isArray(value.trades)||!value.prices) throw Error('invalid')
      setData(value)
    }catch{setData(prev=>({...prev,status:prev.updated?'failed':'unconfigured',error:prev.updated?'Could not reload the snapshot. Last successful data remains visible.':undefined}))}
    finally{setLoading(false)}
  }
  useEffect(()=>{
    void load()
    const timer=window.setInterval(()=>void load(),300_000)
    function change(){setRoute(locationRoute());setMobile(false);setSearchOpen(false);setQuery('');window.scrollTo(0,0)}
    window.addEventListener('hashchange',change)
    return ()=>{clearInterval(timer);window.removeEventListener('hashchange',change)}
  },[])
  const entities=useMemo(()=>[
    ...new Map(data.trades.map(r=>[r.member,{key:'members/'+r.member,title:r.name,subtitle:r.chamber+' · '+r.state,url:href('members',r.member)}])).values(),
    ...new Map(data.trades.filter(r=>r.ticker).map(r=>[r.ticker,{key:'stocks/'+r.ticker,title:r.ticker!,subtitle:r.company,url:href('stocks',r.ticker!)}])).values()
  ],[data.trades])
  const matching=query.trim()?entities.filter(r=>(r.title+' '+r.subtitle).toLowerCase().includes(query.toLowerCase().trim())).slice(0,8):[]
  const today=new Date().toLocaleDateString('en-CA',{timeZone:'America/Toronto'})
  const active=route.page==='members'?'screener':route.page==='trade'?'feed':route.page
  const section=nav.find(([id])=>id===active)?.[1]??'Overview'
  const toggle=(kind:keyof Watch,id:string)=>setWatch(previous=>({...previous,[kind]:previous[kind].includes(id)?previous[kind].filter(x=>x!==id):[...previous[kind],id]}))
  let page
  switch(route.page){
    case 'picks': page=<UltimatePicks data={data} today={today} id={route.id}/>;break
    case 'fda': page=<MarketEvents feed="fda" id={route.id} returns={data.fdaReturns}/>;break
    case 'form4': page=<MarketEvents feed="form4" id={route.id} returns={data.form4Returns}/>;break
    case 'contracts': page=<Contracts company={route.id}/>;break
    case 'screener': page=<Screener data={data} today={today} savedName={route.id}/>;break
    case 'feed': page=<Feed data={data} today={today}/>;break
    case 'members': page=<Profile data={data} id={route.id} today={today} watch={watch} toggle={toggle}/>;break
    case 'stocks': page=<Stock data={data} id={route.id} today={today} watch={watch} toggle={toggle}/>;break
    case 'trade': page=<TradeDetail rows={data.trades} id={route.id}/>;break
    case 'backtest': page=<Backtester data={data} today={today}/>;break
    case 'watchlist': page=<Watchlist data={data} watch={watch} toggle={toggle}/>;break
    case 'settings': page=<SettingsPage data={data} reload={()=>void load()}/>;break
    case 'methodology': page=<Methodology data={data}/>;break
    default: page=<Overview data={data} today={today}/>
  }
  return <div className="shell">
    <a href="#content" className="skip" onClick={e=>{e.preventDefault();document.getElementById('content')?.focus()}}>Skip to content</a>
    {mobile&&<button className="backdrop" aria-label="Close navigation" onClick={()=>setMobile(false)}/>}
    <aside className={'sidebar '+(mobile?'open':'')}><a className="brand" href={href('overview')}><div className="brand-icon"><Activity size={23} strokeWidth={2.6}/></div><div><strong>Road to TFSA <span>Millionaire</span></strong><small>CONGRESSIONAL INTELLIGENCE</small></div></a>
      <nav aria-label="Primary navigation">{nav.map(([id,label,Icon])=><a key={id} className={(active===id?'current ':'')+(id==='settings'?'separator':'')} aria-current={active===id?'page':undefined} href={href(id)}><Icon size={17}/><span>{label}</span></a>)}</nav>
      <div className="sidebar-foot"><div><i className={data.status==='ok'?'live-dot':'offline-dot'}/><span>{data.updated?'Congressional data snapshot':'Awaiting source data'}</span></div><small>{data.updated?'Updated '+torontoTime(data.updated):'No data imported'}</small></div>
    </aside>
    <div className="body">
      <header className="topbar"><div className="breadcrumb"><button className="icon-button mobile-menu" aria-label="Open navigation" onClick={()=>setMobile(!mobile)}>{mobile?<X size={20}/>:<Menu size={20}/>}</button><span>Research</span><ChevronRight size={13}/><strong>{section}</strong></div>
        <div className="search-global" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setSearchOpen(false)}}>
          <label className="search-field"><Search size={17}/><input type="search" aria-label="Global search" aria-controls="search-results" aria-expanded={searchOpen&&Boolean(query)} role="combobox" aria-autocomplete="list" aria-activedescendant={cursor>=0?'result-'+cursor:undefined} placeholder="Search members or tickers" value={query} onFocus={()=>setSearchOpen(true)} onChange={e=>{setQuery(e.target.value);setSearchOpen(true);setCursor(-1)}} onKeyDown={e=>{
            if(e.key==='Escape'){setSearchOpen(false);setCursor(-1)}
            if(e.key==='ArrowDown'&&matching.length){e.preventDefault();setSearchOpen(true);setCursor((cursor+1)%matching.length)}
            if(e.key==='ArrowUp'&&matching.length){e.preventDefault();setSearchOpen(true);setCursor(cursor<0?matching.length-1:(cursor+matching.length-1)%matching.length)}
            if(e.key==='Enter'&&searchOpen&&matching.length)window.location.hash=matching[Math.max(0,cursor)].url
          }}/></label>
          {searchOpen&&query&&<div className="search-results" id="search-results" role="listbox" aria-label="Search results">{matching.length?matching.map((r,i)=><a key={r.key} id={'result-'+i} role="option" aria-selected={cursor===i} href={r.url}><strong>{r.title}</strong><small>{r.subtitle}</small></a>):<p>No matching members or stocks.</p>}</div>}
        </div><a className="icon-button desktop-help" aria-label="Methodology and sources" href={href('methodology')}><CircleHelp size={19}/></a>
      </header>
      <main id="content" tabIndex={-1}>{loading&&!data.updated?<Empty>Loading congressional filings…</Empty>:<div key={route.page+'/'+route.id}>{page}</div>}</main>
      <footer><span>Road to TFSA Millionaire</span><span>Public disclosures · Research use</span><a href={href('methodology')}>Data and methodology</a></footer>
    </div>
  </div>
}
createRoot(document.getElementById('root')!).render(<App/>)
