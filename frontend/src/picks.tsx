import {useEffect,useMemo,useState} from 'react'
import {Empty,Metric,Panel,Table} from './components'
import type {Column} from './components'
import {companyKey} from './contracts'
import type {ContractSnapshot} from './contracts'
import type {MarketSnapshot} from './market-events'
import {days,groups,href,number,torontoTime} from './model'
import type {Snapshot} from './model'
import {Field,Heading} from './research'

const categories=['Congress','Government contracts','FDA approvals','Form 4 purchases'] as const
type Category=(typeof categories)[number]
type Signal={id:string;ticker:string;company:string;date:string;source:Category;label:string;link:string}
type Feeds={contracts?:ContractSnapshot;canada?:ContractSnapshot;fda?:MarketSnapshot;form4?:MarketSnapshot}
type Pick={ticker:string;company:string;score:number;latest:string;coverage:number;signals:Signal[];factors:{source:Category;points:number;count:number}[]}

const sources = [
  ['contracts','contracts.json'],['canada','canadian-contracts.json'],['fda','fda.json'],['form4','form4.json']
] as const

export function rankPicks(data:Snapshot,feeds:Feeds,today:string):Pick[]{
  const signals:Signal[]=[]
  function add(signal:Signal){
    if(!signal.ticker||!signal.date) return
    const age=days(signal.date,today)
    if(age>=0&&age<90) signals.push(signal)
  }
  for(const trade of data.trades){
    if(trade.asset!=='ST'||trade.action!=='Purchase'||!trade.ticker) continue
    const disclosed=(trade.publication??trade.filed).slice(0,10)
    add({id:trade.member+'/'+disclosed,ticker:trade.ticker,company:trade.company,date:disclosed,
         source:'Congress',label:trade.name+' reported a purchase',link:href('members',trade.member)})
  }
  for(const row of [...(feeds.contracts?.awards??[]),...(feeds.canada?.awards??[])]){
    if(!row.date||row.amount===null||row.amount<=0) continue
    for(const ticker of row.tickers){
      // Keep distinct listings distinct when issuer identity has not been cross-verified.
      const listed=row.exchange==='TSX'?ticker+'.TO':row.exchange==='TSXV'?ticker+'.V':ticker
      add({id:row.id,ticker:listed,company:row.match==='Reported parent'?row.parent??row.company:row.company,date:row.date,
           source:'Government contracts',label:row.agency??row.award,link:href('contracts',companyKey(row))})
    }
  }
  for(const event of feeds.fda?.items??[]){
    for(const ticker of event.ticker.split(',').map(value=>value.trim())){
      add({id:(event.application??event.id)+'/'+event.date,ticker,company:event.company,date:event.date,
           source:'FDA approvals',label:event.title,link:href('fda',event.id)})
    }
  }
  for(const event of feeds.form4?.items??[]){
    if(!event.filed) continue
    add({id:event.accession??event.id,ticker:event.ticker,company:event.company,date:event.filed,source:'Form 4 purchases',
         label:event.owners?.map(owner=>owner.name).join(', ')||event.title,link:href('form4',event.id)})
  }
  return [...groups(signals,signal=>signal.ticker).entries()].map(([ticker,rows])=>{
    const deduped=[...new Map(rows.map(row=>[row.source+'/'+row.id,row])).values()]
      .sort((a,b)=>b.date.localeCompare(a.date))
    const factors=categories.map(source=>{
      const evidence=deduped.filter(row=>row.source===source)
      const weighted=evidence.slice(0,3).reduce((total,row)=>total+1-days(row.date,today)/90,0)
      return {source,count:evidence.length,points:evidence.length?10+Math.round(5*weighted):0}
    })
    return {ticker,company:deduped[0].company,latest:deduped[0].date,signals:deduped,factors,
            coverage:factors.filter(factor=>factor.count>0).length,score:factors.reduce((total,factor)=>total+factor.points,0)}
  }).sort((a,b)=>b.score-a.score||b.coverage-a.coverage||b.latest.localeCompare(a.latest)||a.ticker.localeCompare(b.ticker))
}

const methodology='Each source with a signal earns 10 points. Its three most recent signals earn up to 5 more points each, fading linearly over 90 days. Each source contributes at most 25 points. Congress and Form 4 use disclosure or filing dates.'

function PickDetails({pick}:{pick:Pick}){
  return <>
    <Heading title={pick.ticker} description={pick.company} action={<a className="button" href={href('picks')}>Back to picks</a>}/>
    <div className="metrics">
      <Metric label="Signal score" value={pick.score+' / 100'}/>
      <Metric label="Independent source categories" value={pick.coverage+' / 4'}/>
      <Metric label="Most recent signal" value={pick.latest}/>
    </div>
    <Panel title="Score breakdown" description={methodology}>
      <Table rows={pick.factors} rowKey={row=>row.source} defaultSort="points" columns={[
        {id:'source',label:'Source',value:row=>row.source},{id:'count',label:'Signals',value:row=>row.count},
        {id:'points',label:'Points',value:row=>row.points,render:row=>row.points+' / 25'}
      ]}/>
    </Panel>
    <Panel title="Signals behind this pick">
      <Table rows={pick.signals} rowKey={row=>row.source+'/'+row.id} defaultSort="date" limit={15} columns={[
        {id:'date',label:'Signal date',value:row=>row.date},{id:'source',label:'Source',value:row=>row.source},
        {id:'record',label:'Record',value:row=>row.label,render:row=><a href={row.link}>{row.label}</a>}
      ]}/>
    </Panel>
    <p className="footnote">The score measures agreement across disclosures. It does not estimate valuation or future returns.</p>
  </>
}

export function UltimatePicks({data,today,id}:{data:Snapshot;today:string;id?:string}){
  const [feeds,setFeeds]=useState<Feeds>({})
  const [loading,setLoading]=useState(true)
  const [missing,setMissing]=useState<string[]>([])
  const [query,setQuery]=useState('')
  const [minimum,setMinimum]=useState(2)
  useEffect(()=>{
    const controller=new AbortController()
    async function load(){
      const results=await Promise.allSettled(sources.map(async ([key,file])=>{
        const response=await fetch(import.meta.env.BASE_URL+'data/'+file,{signal:controller.signal,cache:'no-cache'})
        if(!response.ok) throw Error(file)
        return [key,await response.json()] as const
      }))
      if(controller.signal.aborted) return
      setFeeds(previous=>({...previous,...Object.fromEntries(results.flatMap(result=>result.status==='fulfilled'?[result.value]:[]))}))
      setMissing(results.flatMap((result,index)=>result.status==='rejected'?[sources[index][0]]:[]))
      setLoading(false)
    }
    void load()
    const timer=setInterval(()=>void load(),15*60_000)
    return ()=>{controller.abort();clearInterval(timer)}
  },[])
  const picks=useMemo(()=>rankPicks(data,feeds,today),[data,feeds,today])
  if(id){
    const pick=picks.find(row=>row.ticker===id)
    return pick?<PickDetails pick={pick}/>:<><Heading title="The Ultimate Picks" description={id} action={<a className="button" href={href('picks')}>Back to picks</a>}/><Empty>{loading?'Loading signals…':'No recent signals for this ticker.'}</Empty></>
  }
  const search=query.trim().toLowerCase()
  const rows=picks.filter(pick=>pick.coverage>=minimum&&(!search||(pick.ticker+' '+pick.company).toLowerCase().includes(search)))
  const columns:Column<Pick>[]=[
    {id:'score',label:'Score',value:row=>row.score,render:row=><strong>{row.score} / 100</strong>},
    {id:'ticker',label:'Ticker',value:row=>row.ticker,render:row=><a href={href('picks',row.ticker)}>{row.ticker}</a>},
    {id:'company',label:'Company',value:row=>row.company},
    {id:'coverage',label:'Sources',value:row=>row.coverage,render:row=>row.coverage+' / 4'},
    ...categories.map((source,index)=>({id:'source'+index,label:source,value:(row:Pick)=>row.factors[index].count})),
    {id:'latest',label:'Latest signal',value:row=>row.latest}
  ]
  const stale=Object.entries(feeds).filter(([,snapshot])=>snapshot.error).map(([key])=>key)
  const labels:Record<string,string>={contracts:'U.S. contracts',canada:'Canadian contracts',fda:'FDA approvals',form4:'Form 4'}
  return <>
    <Heading title="The Ultimate Picks" description="Ranked stocks with overlapping congressional purchases, government contracts, FDA approvals and SEC Form 4 buys."/>
    {(missing.length>0||stale.length>0)&&<div className="notice" role="alert">{[...new Set([...missing,...stale])].map(key=>labels[key]).join(', ')} could not be refreshed. Rankings use available snapshots.</div>}
    <Panel title="Cross-source signals" description={methodology}>
      <div className="fields">
        <Field label="Ticker or company"><input value={query} onChange={event=>setQuery(event.target.value)}/></Field>
        <Field label="Minimum source categories"><select value={minimum} onChange={event=>setMinimum(Number(event.target.value))}>{[1,2,3,4].map(count=><option key={count} value={count}>{number(count)}</option>)}</select></Field>
      </div>
      {loading?<Empty>Loading signals…</Empty>:<Table rows={rows} columns={columns} rowKey={row=>row.ticker} defaultSort="score" limit={20} empty="No tickers meet these filters in the available 90-day window."/>}
    </Panel>
    <p className="footnote">Each source has its own publication lag and coverage. Canadian listing symbols use .TO or .V where applicable. Scores measure agreement across disclosures and do not forecast stock returns.</p>
    <p className="footnote">Congress updated {torontoTime(data.updated)} · FDA {torontoTime(feeds.fda?.updated)} · Form 4 {torontoTime(feeds.form4?.updated)} · U.S. contracts {torontoTime(feeds.contracts?.updated)} · Canadian contracts {torontoTime(feeds.canada?.updated)}</p>
  </>
}
