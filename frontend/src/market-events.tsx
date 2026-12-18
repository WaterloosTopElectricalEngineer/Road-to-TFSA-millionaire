import {useEffect,useState} from 'react'
import {ExternalLink} from 'lucide-react'
import {Change,Empty,Panel,Table} from './components'
import type {EventReturn} from './model'
import type {Column} from './components'
import {currency,href,number,torontoTime} from './model'
import {Field,Heading} from './research'

type Owner={name:string;role:string}
type Product={brand_name?:string;dosage_form?:string;route?:string;marketing_status?:string;active_ingredients?:{name:string;strength:string}[]}
export type MarketEvent={id:string;company:string;ticker:string;date:string;title:string;url:string;
  kind?:string;application?:string;classification?:string;products?:Product[];indication?:string;
  issuerCik?:string;ownershipEstimate?:{after:number;before:number;change:number;sharesOutstanding:number;asof:string;accession:string}|null;
  filed?:string;planned?:boolean;owners?:Owner[];shares?:number|null;price?:number|null;amount?:number|null;following?:number|null;
  ownership?:string;notes?:string[];remarks?:string;nature?:string;accession?:string}
export type MarketSnapshot={updated?:string;error?:string;from?:string;provider?:string;indexed?:number;scanned?:number;items?:MarketEvent[]}
export type EventFeed='fda'|'form4'

const stockChangeLabel=(feed:EventFeed)=>feed==='fda'?'Stock change since approval':'Stock change since purchase'
const money=(value?:number|null)=>currency(value,2)
const ownershipPercent=(value?:number,change=false)=>{
  if(value===undefined) return '—'
  const unit=change?' pp':'%'
  if(value>0&&value<0.000001) return (change?'+':'')+'<0.000001'+unit
  return (change&&value>0?'+':'')+number(value,6)+unit
}
const participants=(event:MarketEvent,field:keyof Owner)=>event.owners?.map(owner=>owner[field]).join(' · ')??''
function SourceLink({event,feed}:{event:MarketEvent;feed:EventFeed}){
  const url=event.url
  if(feed==='fda'&&!url.startsWith('https://www.accessdata.fda.gov/scripts/cder/daf/')) return null
  if(feed==='form4'&&!url.startsWith('https://www.sec.gov/Archives/edgar/data/')) return null
  return <a className="button" href={url} target="_blank" rel="noreferrer">{feed==='fda'?'FDA application':'SEC filing'} <ExternalLink size={14}/></a>
}

function EventDetails({event,feed,moves}:{event:MarketEvent;feed:EventFeed;moves:EventReturn[]}){
  const isFda=feed==='fda'
  const facts=isFda?[
    ['Approval date',event.date],['Application',event.application],['Approval type',event.kind],['Submission class',event.classification]
  ]:[
    ['Transaction date',event.date],['Filed',event.filed],['Shares bought',number(event.shares,4)],
    ['Reported price per share',money(event.price)],['Estimated transaction value',money(event.amount)],
    ['Reported position before',ownershipPercent(event.ownershipEstimate?.before)],
    ['Reported position after',ownershipPercent(event.ownershipEstimate?.after)],
    ['Ownership change',ownershipPercent(event.ownershipEstimate?.change,true)],
    ['Issuer shares outstanding',number(event.ownershipEstimate?.sharesOutstanding)],
    ['Shares outstanding as of',event.ownershipEstimate?.asof],
    ['Shares after transaction',number(event.following,4)],['Ownership',event.ownership],['Nature of ownership',event.nature],['Accession',event.accession]
  ]
  return <>
    <Heading title={event.title} description={event.company+' · '+event.ticker} action={<a className="button" href={href(feed)}>Back to {isFda?'approvals':'purchases'}</a>}/>
    <Panel title={isFda?'Approval details':'Purchase details'} action={<SourceLink event={event} feed={feed}/>}>
      <dl className="details">{facts.map(([key,value])=><div key={key}><dt>{key}</dt><dd>{value||'—'}</dd></div>)}</dl>
    </Panel>
    <Panel title={stockChangeLabel(feed)} description={`From the first split-adjusted market close on or after the ${isFda?'approval':'purchase'} date to the latest covered market close.`}>
      {moves.length?<div className="copy">{moves.map(move=><p key={move.ticker}><strong>{move.ticker} <Change value={move.value}/></strong><br/>{move.start} to {move.end}</p>)}</div>:<Empty>Comparable closing prices are unavailable for this record.</Empty>}
    </Panel>
    {isFda?<>
      <Panel title="Approved products">
        {event.products?.length?<div className="copy">{event.products.map((product,index)=><p key={index}><strong>{product.brand_name??event.title}</strong><br/>{product.active_ingredients?.map(ingredient=>ingredient.name+' '+ingredient.strength).join(' · ')}<br/>{[product.dosage_form,product.route,product.marketing_status].filter(Boolean).join(' · ')}</p>)}</div>:<Empty>Product details are unavailable.</Empty>}
      </Panel>
      <Panel title="Indications and usage in current FDA labeling" description="Current labeling may cover more than the selected approval action.">
        {event.indication?<div className="copy"><p>{event.indication}</p></div>:<Empty>No label text was found for this application. Consult the FDA application for official approval documents.</Empty>}
      </Panel>
    </>:<>
      <Panel title="Reporting owners and roles" description="Joint filings can identify several reporting owners for one transaction.">
        <div className="copy">{event.owners?.map((owner,index)=><p key={index}><strong>{owner.name}</strong><br/>{owner.role}</p>)}</div>
      </Panel>
      <Panel title="How ownership is estimated">
        <div className="copy"><p>Shares on this Form 4 line divided by the issuer’s last eligible reported shares outstanding. The change shows purchased shares as a percentage of those same outstanding shares, in percentage points. Other accounts, share classes, and securities may be held separately.</p>
          {event.ownershipEstimate&&/^\d{10}-\d{2}-\d{6}$/.test(event.ownershipEstimate.accession)&&event.issuerCik&&/^\d{1,10}$/.test(event.issuerCik)&&<p><a href={'https://www.sec.gov/Archives/edgar/data/'+Number(event.issuerCik)+'/'+event.ownershipEstimate.accession.replaceAll('-','')+'/'+event.ownershipEstimate.accession+'-index.htm'} target="_blank" rel="noreferrer">SEC shares-outstanding filing <ExternalLink size={14}/></a></p>}
        </div>
      </Panel>
      <Panel title="Transaction notes">
        {event.notes?.length||event.remarks?<div className="copy">{event.notes?.map((note,index)=><p key={index}>{note}</p>)}{event.remarks&&<p>{event.remarks}</p>}</div>:<Empty>No transaction footnotes or filing remarks are available in this snapshot.</Empty>}
      </Panel>
    </>}
  </>
}

export function MarketEvents({feed,id,returns}:{feed:EventFeed;id?:string;returns?:Record<string,EventReturn[]>}){
  const [data,setData]=useState<MarketSnapshot>()
  const [error,setError]=useState('')
  const [query,setQuery]=useState('')
  const [start,setStart]=useState('')
  const [end,setEnd]=useState('')
  useEffect(()=>{
    const controller=new AbortController()
    fetch(import.meta.env.BASE_URL+'data/'+feed+'.json',{signal:controller.signal,cache:'no-cache'}).then(response=>{
      if(!response.ok) throw Error('Snapshot unavailable')
      return response.json() as Promise<MarketSnapshot>
    }).then(setData).catch(()=>{
      if(!controller.signal.aborted) setError('The snapshot could not be loaded.')
    })
    return ()=>controller.abort()
  },[feed])
  const isFda=feed==='fda'
  const title=isFda?'FDA Approvals':'SEC Form 4'
  const items=data?.items??[]
  if(id){
    const event=items.find(row=>row.id===id)
    return event?<EventDetails event={event} feed={feed} moves={returns?.[event.id]??[]}/>:<><Heading title={title} description={error||'Approval and filing research.'} action={<a className="button" href={href(feed)}>Back to list</a>}/><Empty>{!data&&!error?'Loading details…':'This record is outside the current snapshot.'}</Empty></>
  }
  const search=query.trim().toLowerCase()
  const rows=items.filter(event=>(!start||event.date>=start)&&(!end||event.date<=end)&&
    (!search||[event.company,event.ticker,event.title,participants(event,'name'),participants(event,'role')].some(value=>value?.toLowerCase().includes(search))))
  const company:Column<MarketEvent>={id:'company',label:'Company',value:row=>row.company,render:row=><a href={href(feed,row.id)}>{row.company}</a>}
  const security:Column<MarketEvent>={id:'title',label:isFda?'Product':'Security',value:row=>row.title,render:row=><a href={href(feed,row.id)}>{row.title}</a>}
  const stockChange:Column<MarketEvent>={
    id:'change',label:stockChangeLabel(feed),value:row=>returns?.[row.id]?.[0]?.value??null,
    render:row=>returns?.[row.id]?.length
      ?<div className="table-primary">{returns[row.id].map(move=><span key={move.ticker}>{move.ticker} <Change value={move.value}/></span>)}</div>
      :<Change value={null}/>
  }
  const columns:Column<MarketEvent>[]=[
    {id:'date',label:isFda?'Approval date':'Purchase date',value:row=>row.date},
    {id:'ticker',label:'Ticker',value:row=>row.ticker},
    ...(isFda?[company,security,
      {id:'kind',label:'Approval type',value:(row:MarketEvent)=>row.kind??null},
      stockChange
    ]:[
      {id:'role',label:'Role',value:(row:MarketEvent)=>participants(row,'role')},
      {id:'shares',label:'Shares',value:(row:MarketEvent)=>row.shares??null},
      {id:'amount',label:'Estimated value',value:(row:MarketEvent)=>row.amount??null,render:(row:MarketEvent)=>money(row.amount)},
      {id:'filed',label:'Filed',value:(row:MarketEvent)=>row.filed??null},
      {id:'ownershipAfter',label:'Reported ownership after',value:(row:MarketEvent)=>row.ownershipEstimate?.after??null,render:(row:MarketEvent)=>ownershipPercent(row.ownershipEstimate?.after)},
      {id:'ownershipChange',label:'Ownership change',value:(row:MarketEvent)=>row.ownershipEstimate?.change??null,render:(row:MarketEvent)=>ownershipPercent(row.ownershipEstimate?.change,true)},
      stockChange,company,security,{id:'owner',label:'Buyer or reporting owner',value:(row:MarketEvent)=>participants(row,'name')}
    ])
  ]
  return <>
    <Heading title={title} description={isFda?'Original drug approvals and efficacy supplements for sponsors matched to a public ticker.':'Reported open-market or private purchases of non-derivative securities by insiders of listed companies.'}/>
    {(error||data?.error)&&<div className="notice" role="alert">{data?.error??error}</div>}
    {data?.updated&&<p className="footnote">Refreshed {torontoTime(data.updated)}{data.scanned!==undefined?' · '+number(data.scanned)+' of '+number(data.indexed)+' indexed filings reviewed':''}</p>}
    {data?.provider==='Tracefour'&&<p className="footnote">SEC EDGAR data via <a href="https://tracefour.com/filings">Tracefour</a>, licensed <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>. The tracker filters the feed to matched public tickers and formats the purchase details.</p>}
    <Panel title={isFda?'Approval actions':'Insider purchases'} description={number(rows.length)+' of '+number(items.length)+' records shown'}>
      <div className="fields">
        <Field label={isFda?'Company, ticker, or product':'Company, ticker, buyer, or role'}><input value={query} onChange={event=>setQuery(event.target.value)}/></Field>
        <Field label="Date from"><input type="date" value={start} onChange={event=>setStart(event.target.value)}/></Field>
        <Field label="Date to"><input type="date" value={end} onChange={event=>setEnd(event.target.value)}/></Field>
      </div>
      {!data&&!error?<Empty>Loading records…</Empty>:<Table rows={rows} columns={columns} rowKey={row=>row.id} defaultSort="date" limit={20} empty="No records match these filters."/>}
    </Panel>
    {!isFda&&<p className="footnote">Ownership percentages estimate the position on each filing line. A dash means the holdings or a reliable outstanding-share count is unavailable. Changes are in percentage points (pp).</p>}
    {!isFda&&<p className="footnote">Stock change uses split-adjusted market closes from the purchase date or next trading session. A dash means comparable prices are unavailable.</p>}
    <p className="footnote">{isFda?'Coverage is limited to Drugs@FDA actions in the past 90 days and sponsors that match the SEC ticker directory or a verified parent. Stock change uses split-adjusted closing prices and can be negative.':data?.provider==='Tracefour'?'The fallback uses up to 500 recent purchase records from Tracefour’s 14-day EDGAR feed. Open the original filing for full security descriptions and footnotes.':'The feed reviews up to 700 Form 4 filings from the two most recent available daily indexes. It excludes grants, sales, option exercises, derivatives, and amended filings.'}</p>
  </>
}
