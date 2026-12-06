import {useEffect,useState} from 'react'
import {ExternalLink} from 'lucide-react'
import {currency,number,torontoTime} from './model'
import {Empty,Panel,Table} from './components'
import type {Column} from './components'
import {Field,Heading} from './research'

type Award={
  id:string;award:string;company:string;parent:string|null;date:string|null;amount:number|null;
  agency:string|null;contractType:string|null;description:string|null;naics:string|null;industry:string|null;
  size:string;businessCategories:string[];tickers:string[];match:string|null;options:string;optionTickers:string[]
}
type ContractSnapshot={
  updated?:string;start?:string;end?:string;recentLimit?:number;largeLimit?:number;capped?:boolean;error?:string;
  stockSource?:boolean;stockSourceCached?:string|null;optionVenues?:number;awards?:Award[]
}

const initial={query:'',from:'',to:'',options:'',size:'',industry:'',category:'',contractType:'',minimum:'',maximum:''}

const columns:Column<Award>[]=[
  {id:'date',label:'Award date',value:r=>r.date},
  {id:'company',label:'Award recipient',value:r=>r.company,render:r=><div className="table-primary"><strong>{r.company}</strong><small title={r.description??''}>{r.description??r.award}</small></div>},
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

export function Contracts(){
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
  const awards=data?.awards??[]
  const industries=[...new Set(awards.map(r=>r.industry).filter((v):v is string=>Boolean(v)))].sort()
  const categories=[...new Set(awards.flatMap(r=>r.businessCategories))].sort()
  const types=[...new Set(awards.map(r=>r.contractType).filter((v):v is string=>Boolean(v)))].sort()
  const search=filters.query.trim().toLowerCase()
  const rows=awards.filter(r=>
    (!search||[r.company,r.parent,r.award,r.agency,r.description,...r.tickers].some(s=>s?.toLowerCase().includes(search)))&&
    (!filters.from||(r.date!==null&&r.date>=filters.from))&&(!filters.to||(r.date!==null&&r.date<=filters.to))&&
    (!filters.options||(filters.options==='Ticker matched'?r.tickers.length>0:r.options===filters.options))&&
    (!filters.size||r.size===filters.size)&&(!filters.industry||r.industry===filters.industry)&&
    (!filters.category||r.businessCategories.includes(filters.category))&&(!filters.contractType||r.contractType===filters.contractType)&&
    (!filters.minimum||(r.amount!==null&&r.amount>=Number(filters.minimum)))&&
    (!filters.maximum||(r.amount!==null&&r.amount<=Number(filters.maximum))))
  const select=(field:keyof typeof initial,label:string,choices:string[])=><Field label={label}><select value={filters[field]} onChange={e=>setFilters({...filters,[field]:e.target.value})}><option value="">Any</option>{choices.map(value=><option key={value}>{value}</option>)}</select></Field>
  return <>
    <Heading title="Government Contracts" description="Screen newly signed U.S. federal prime contracts by recipient, industry, and award amount." action={<a className="button" href="https://www.usaspending.gov/search" target="_blank" rel="noreferrer">USAspending.gov <ExternalLink size={15}/></a>}/>
    {(failed||data?.error)&&<div className="notice" role="alert">{data?.error??'The government contracts snapshot could not be loaded.'}</div>}
    {data?.updated&&<p className="footnote">Refreshed {torontoTime(data.updated)} · {data.start} to {data.end}{data.capped?' · Up to '+number(data.recentLimit)+' newest and '+number(data.largeLimit)+' largest awards':''}</p>}
    {data?.updated&&(!data.stockSource||data.optionVenues!==4)&&<p className="footnote">Market reference data is incomplete. Unconfirmed listings are marked Unknown.</p>}
    {data?.stockSourceCached&&<p className="footnote">Ticker matches use the SEC directory cached on {data.stockSourceCached}.</p>}
    <Panel title="Federal contract awards" description={number(rows.length)+' of '+number(awards.length)+' imported awards match'} action={<button className="button" onClick={()=>setFilters(initial)}>Reset filters</button>}>
      <div className="fields">
        <Field label="Recipient, ticker, or agency"><input value={filters.query} onChange={e=>setFilters({...filters,query:e.target.value})}/></Field>
        <Field label="Award date from"><input type="date" value={filters.from} onChange={e=>setFilters({...filters,from:e.target.value})}/></Field>
        <Field label="Award date to"><input type="date" value={filters.to} onChange={e=>setFilters({...filters,to:e.target.value})}/></Field>
        {select('options','Stock and options',['Listed on Cboe','Ticker matched','No Cboe match','Unknown'])}
        {select('size','Business size',['Small business','Not designated small','Unknown'])}
        {select('industry','NAICS industry',industries)}
        {select('category','Recipient type',categories)}
        {select('contractType','Contract type',types)}
        <Field label="Minimum obligations (USD)"><input type="number" value={filters.minimum} onChange={e=>setFilters({...filters,minimum:e.target.value})}/></Field>
        <Field label="Maximum obligations (USD)"><input type="number" value={filters.maximum} onChange={e=>setFilters({...filters,maximum:e.target.value})}/></Field>
      </div>
      {!data&&!failed?<Empty>Loading contracts…</Empty>:<Table rows={rows} columns={columns} rowKey={r=>r.id} defaultSort="date" limit={20} empty="No awards match the selected filters."/>}
    </Panel>
    <p className="footnote">Amounts are total federal obligations as reported for each award. Business size and type come from USAspending.gov. Tickers are matched by company name against the SEC directory, including reported parents when available. Options status covers the Cboe directories checked during the refresh.</p>
  </>
}
