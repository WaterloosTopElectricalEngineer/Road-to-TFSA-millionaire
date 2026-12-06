import {useEffect,useMemo,useState} from 'react'
import {ExternalLink} from 'lucide-react'
import {currency,groups,href,number,torontoTime} from './model'
import {Empty,Metric,Panel,Table} from './components'
import type {Column} from './components'
import {Field,Heading} from './research'
import {awardThemes,contractThemes} from './contract-themes'
import {contractPotential} from './contract-potential'

type Award={
  id:string;award:string;company:string;parent:string|null;date:string|null;amount:number|null;
  agency:string|null;contractType:string|null;description:string|null;naics:string|null;industry:string|null;
  size:string;businessCategories:string[];tickers:string[];match:string|null;options:string;optionTickers:string[]
}
type ContractSnapshot={
  updated?:string;start?:string;end?:string;recentLimit?:number;largeLimit?:number;capped?:boolean;error?:string;
  stockSource?:boolean;stockSourceCached?:string|null;optionVenues?:number;awards?:Award[]
}

const initial={theme:'',query:'',from:'',to:'',options:'',size:'',industry:'',category:'',contractType:'',minimum:'',maximum:''}

type RankedAward=Award&{themes:ReturnType<typeof awardThemes>;score:ReturnType<typeof contractPotential>}
const companyKey=(name:string)=>name.trim().toLocaleLowerCase('en-US')
const columns:Column<RankedAward>[]=[
  {id:'potential',label:'Contract potential',value:r=>r.score.total,render:r=><div className="table-primary"><strong>{r.score.total} / 100</strong><small title={r.themes.map(theme=>theme.name).join(', ')}>{r.themes[0]?.name??'Other industry'}</small></div>},
  {id:'date',label:'Award date',value:r=>r.date},
  {id:'company',label:'Award recipient',value:r=>r.company,render:r=><div className="table-primary"><a href={href('contracts',companyKey(r.company))}>{r.company}</a><small title={r.description??''}>{r.description??r.award}</small></div>},
  {id:'ticker',label:'Stock ticker',value:r=>r.tickers.join(', '),render:r=>r.tickers.length?<div className="table-primary"><strong>{r.tickers.join(', ')}</strong><small title={r.parent??''}>{r.match}{r.match==='Reported parent'?' · '+r.parent:''}</small></div>:'—'},
  {id:'options',label:'Stock options',value:r=>r.options,render:r=><div className="table-primary">{r.options}<small>{r.optionTickers.join(', ')}</small></div>},
  {id:'amount',label:'Obligated (USD)',value:r=>r.amount,render:r=>currency(r.amount,2)},
  {id:'size',label:'Business size',value:r=>r.size},
  {id:'industry',label:'Industry (NAICS)',value:r=>r.industry,render:r=><div className="table-primary">{r.naics??'—'}<small title={r.industry??''}>{r.industry}</small></div>},
  {id:'category',label:'Recipient type',value:r=>r.businessCategories.join(', '),render:r=><span title={r.businessCategories.join(', ')}>{r.businessCategories.find(c=>!['Category Business','Special Designations','Small Business','Not Designated a Small Business'].includes(c))??r.businessCategories[0]??'—'}</span>},
  {id:'contractType',label:'Contract type',value:r=>r.contractType},
  {id:'agency',label:'Awarding agency',value:r=>r.agency},
  {id:'source',label:'Award ID',value:r=>r.award,render:r=><a href={'https://www.usaspending.gov/award/'+encodeURIComponent(r.id)} target="_blank" rel="noreferrer">{r.award} <ExternalLink size={12}/></a>}
]

function CompanyAnalysis({rows}:{rows:RankedAward[]}){
  const company=rows[0].company
  const score=rows[0].score
  const amounts=rows.flatMap(row=>row.amount===null?[]:[row.amount])
  const total=amounts.length?amounts.reduce((sum,amount)=>sum+amount,0):null
  const biggest=amounts.length?Math.max(...amounts):null
  const latest=rows.flatMap(row=>row.date?[row.date]:[]).sort().at(-1)
  const matches=[...new Set(rows.flatMap(row=>row.match==='Reported parent'?[]:row.tickers))].sort()
  const parents=[...new Set(rows.flatMap(row=>row.match==='Reported parent'&&row.parent?[row.parent+' ('+row.tickers.join(', ')+')']:[]))]
  const options=[...new Set(rows.flatMap(row=>row.optionTickers))].sort()
  const themes=contractThemes.flatMap(theme=>{
    const matching=rows.filter(row=>row.themes.some(candidate=>candidate.name===theme.name))
    return matching.length?[{...theme,matching}]:[]
  })
  const agencies=[...new Set(rows.flatMap(row=>row.agency?[row.agency]:[]))].sort()
  return <>
    <Heading title={company} description="Company analysis based on its imported federal contract awards." action={<a className="button" href={href('contracts')}>Back to contracts</a>}/>
    <div className="metrics">
      <Metric label="Federal obligations" value={currency(total,2)} detail="Sum across imported awards"/>
      <Metric label="Awards in snapshot" value={number(rows.length)} detail={latest?'Latest signed '+latest:'Award date unavailable'}/>
      <Metric label="Largest award" value={currency(biggest,2)}/>
      <Metric label="Awarding agencies" value={number(agencies.length)} detail={agencies.join(', ')}/>
    </div>
    <Panel title="Contract potential score" description={score.total+' / 100 · Calculated for this recipient across the imported awards.'}>
      <Table rows={score.factors} rowKey={row=>row.name} defaultSort="points" columns={[
        {id:'factor',label:'Factor',value:row=>row.name},{id:'points',label:'Points',value:row=>row.points,render:row=>row.points+' / '+row.max},
        {id:'method',label:'How it is scored',value:row=>row.method}
      ]}/>
    </Panel>
    <div className="dashboard-grid equal">
      <Panel title="Stock and company details"><div className="copy">
        <p>Direct ticker match: {matches.join(', ')||'Unavailable'}</p>
        <p>Reported listed parent: {parents.join(', ')||'Unavailable'}</p>
        <p>Cboe-listed options: {options.join(', ')||'No confirmed match'}</p>
        <p>Procurement business size: {[...new Set(rows.map(row=>row.size))].join(', ')}</p>
        <p>Recipient classifications: {[...new Set(rows.flatMap(row=>row.businessCategories))].join(', ')||'Unavailable'}</p>
        {[...new Set(rows.flatMap(row=>row.tickers))].map(ticker=><p key={ticker}><a href={'https://www.sec.gov/edgar/search/#/?q='+encodeURIComponent(ticker)} target="_blank" rel="noreferrer">SEC filings for {ticker} <ExternalLink size={12}/></a></p>)}
      </div></Panel>
      <Panel title="Industry themes" description="Keyword matches in award descriptions and NAICS labels.">
        {themes.length?<div className="copy">{themes.map(theme=><p key={theme.name}><strong>{theme.name}</strong><br/>{theme.focus}<br/>{theme.matching.length} matching {theme.matching.length===1?'award':'awards'} · Matched text: {[...new Set(theme.matching.flatMap(row=>row.themes.filter(match=>match.name===theme.name).map(match=>match.evidence.toLowerCase())))].slice(0,6).join(', ')}</p>)}</div>:<Empty>No imported awards matched the selected industry themes.</Empty>}
      </Panel>
    </div>
    <Panel title="Company contract history" description="Awards in the current tracker snapshot. Open an award for its official record.">
      <Table rows={rows} columns={columns.filter(column=>column.id!=='company')} rowKey={row=>row.id} defaultSort="date" limit={15}/>
    </Panel>
    <Panel title="Award descriptions"><div className="copy">{rows.filter(row=>row.description).slice(0,12).map(row=><p key={row.id}><strong>{row.award}</strong> · {row.description}</p>)}</div></Panel>
    <p className="footnote">The score measures federal contract activity in this snapshot. Stock performance, market valuation, revenue impact and the recipient’s complete contract history are outside this analysis.</p>
  </>
}

export function Contracts({company}:{company?:string}){
  const [data,setData]=useState<ContractSnapshot>()
  const [failed,setFailed]=useState(false)
  const [filters,setFilters]=useState(initial)
  useEffect(()=>{
    const controller=new AbortController()
    async function load(){
      try{
        const response=await fetch(import.meta.env.BASE_URL+'data/contracts.json',{signal:controller.signal,cache:'no-cache'})
        if(!response.ok) throw Error('Snapshot unavailable')
        const snapshot=await response.json() as ContractSnapshot
        setData(snapshot)
        setFailed(false)
      }catch(error){
        if(!(error instanceof DOMException&&error.name==='AbortError')) setFailed(true)
      }
    }
    void load()
    const timer=setInterval(()=>void load(),15*60_000)
    return ()=>{controller.abort();clearInterval(timer)}
  },[])
  const awards=useMemo(()=>{
    const eligible=(data?.awards??[]).filter(row=>row.tickers.length>0)
    const asOf=data?.end??eligible.flatMap(row=>row.date?[row.date]:[]).sort().at(-1)??''
    const scores=new Map([...groups(eligible,row=>companyKey(row.company))].map(([name,rows])=>[name,contractPotential(rows,asOf)]))
    return eligible.map(row=>({...row,themes:awardThemes(row.description,row.industry),score:scores.get(companyKey(row.company))!}))
  },[data])
  const industries=[...new Set(awards.map(r=>r.industry).filter((v):v is string=>Boolean(v)))].sort()
  const categories=[...new Set(awards.flatMap(r=>r.businessCategories))].sort()
  const types=[...new Set(awards.map(r=>r.contractType).filter((v):v is string=>Boolean(v)))].sort()
  const search=filters.query.trim().toLowerCase()
  const rows=awards.filter(r=>
    (!filters.theme||r.themes.some(theme=>theme.name===filters.theme))&&
    (!search||[r.company,r.parent,r.award,r.agency,r.description,...r.tickers].some(s=>s?.toLowerCase().includes(search)))&&
    (!filters.from||(r.date!==null&&r.date>=filters.from))&&(!filters.to||(r.date!==null&&r.date<=filters.to))&&
    (!filters.options||r.options===filters.options)&&
    (!filters.size||r.size===filters.size)&&(!filters.industry||r.industry===filters.industry)&&
    (!filters.category||r.businessCategories.includes(filters.category))&&(!filters.contractType||r.contractType===filters.contractType)&&
    (!filters.minimum||(r.amount!==null&&r.amount>=Number(filters.minimum)))&&
    (!filters.maximum||(r.amount!==null&&r.amount<=Number(filters.maximum))))
  const select=(field:keyof typeof initial,label:string,choices:string[])=><Field label={label}><select value={filters[field]} onChange={e=>setFilters({...filters,[field]:e.target.value})}><option value="">Any</option>{choices.map(value=><option key={value}>{value}</option>)}</select></Field>
  if(company){
    const matching=awards.filter(row=>companyKey(row.company)===company)
    if(matching.length) return <CompanyAnalysis rows={matching}/>
    return <><Heading title="Company analysis" description={company} action={<a className="button" href={href('contracts')}>Back to contracts</a>}/>
      <Empty>{!data&&!failed?'Loading contracts…':'No contracts for this recipient are available in the current snapshot.'}</Empty></>
  }
  return <>
    <Heading title="Government Contracts" description="New U.S. federal prime contracts with a public ticker match for the recipient or its reported parent." action={<a className="button" href="https://www.usaspending.gov/search" target="_blank" rel="noreferrer">USAspending.gov <ExternalLink size={15}/></a>}/>
    {(failed||data?.error)&&<div className="notice" role="alert">{data?.error??'The government contracts snapshot could not be loaded.'}</div>}
    {data?.updated&&<p className="footnote">Refreshed {torontoTime(data.updated)} · {data.start} to {data.end}{data.capped?' · Up to '+number(data.recentLimit)+' newest and '+number(data.largeLimit)+' largest awards':''}</p>}
    {data?.updated&&(!data.stockSource||data.optionVenues!==4)&&<p className="footnote">Market reference data is incomplete. Unconfirmed listings are marked Unknown.</p>}
    {data?.stockSourceCached&&<p className="footnote">Ticker matches use the SEC directory cached on {data.stockSourceCached}.</p>}
    <Panel title="Federal contract awards" description={number(rows.length)+' of '+number(awards.length)+' awards with public ticker matches shown'} action={<button className="button" onClick={()=>setFilters(initial)}>Reset filters</button>}>
      <div className="fields">
        <Field label="Recipient, ticker, or agency"><input value={filters.query} onChange={e=>setFilters({...filters,query:e.target.value})}/></Field>
        <Field label="Award date from"><input type="date" value={filters.from} onChange={e=>setFilters({...filters,from:e.target.value})}/></Field>
        <Field label="Award date to"><input type="date" value={filters.to} onChange={e=>setFilters({...filters,to:e.target.value})}/></Field>
        {select('options','Stock and options',['Listed on Cboe','No Cboe match','Unknown'])}
        {select('size','Business size',['Small business','Not designated small','Unknown'])}
        {select('theme','Industry theme',contractThemes.map(theme=>theme.name))}
        {select('industry','NAICS industry',industries)}
        {select('category','Recipient type',categories)}
        {select('contractType','Contract type',types)}
        <Field label="Minimum obligations (USD)"><input type="number" value={filters.minimum} onChange={e=>setFilters({...filters,minimum:e.target.value})}/></Field>
        <Field label="Maximum obligations (USD)"><input type="number" value={filters.maximum} onChange={e=>setFilters({...filters,maximum:e.target.value})}/></Field>
      </div>
      {!data&&!failed?<Empty>Loading contracts…</Empty>:<Table rows={rows} columns={columns} rowKey={r=>r.id} defaultSort="potential" limit={20} empty="No awards match the selected filters."/>}
    </Panel>
    <p className="footnote">Contract potential scores weight obligations, award recency, repeat awards and agency breadth. Industry themes and options are separate filters. Amounts are total federal obligations as reported for each award. Business size and type come from USAspending.gov. Tickers are matched by company name against the SEC directory, including reported parents when available. Options status covers the Cboe directories checked during the refresh.</p>
  </>
}
