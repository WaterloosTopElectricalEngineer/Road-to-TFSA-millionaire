import {useEffect,useMemo,useState} from 'react'
import {Empty,Metric,Panel,Table} from './components'
import type {Column} from './components'
import {href,number,torontoTime} from './model'
import {categories,rankPicks,research} from './pick-ranking'
import type {Feeds,Pick} from './pick-ranking'
import type {Snapshot} from './model'
import {Field,Heading} from './research'

const sources = [
  ['contracts','contracts.json'],['canada','canadian-contracts.json'],['fda','fda.json'],['form4','form4.json']
] as const

const methodology='Source weights out of 100 are Form 4 purchases 40, FDA approvals 35, government contracts 20 and congressional purchases 5. Signals fade with age and up to three signals earn credit in each category.'

function PickResearch(){
  return <Panel title="Research behind the weights" description="The weights are evidence-informed judgments. The studies use different samples and horizons, and the combined score has not been backtested.">
    <div className="copy">
      {Object.entries(research).sort((a,b)=>b[1].max-a[1].max).map(([source,weight])=><p key={source}><strong>{source} · up to {weight.max} points</strong><br/>{weight.summary} The signal halves in {weight.halfLife} days. <a href={weight.paper} target="_blank" rel="noreferrer">{weight.citation}</a></p>)}
      <p>The strongest three signals within 90 days get 65%, 25% and 10% of their source weight before adjustments. Government awards are scaled by reported amount in local currency up to 100 million. Congress and Form 4 use disclosure or filing dates.</p>
    </div>
  </Panel>
}

function PickDetails({pick}:{pick:Pick}){
  return <>
    <Heading title={pick.ticker} description={pick.company} action={<a className="button" href={href('picks')}>Back to picks</a>}/>
    <div className="metrics">
      <Metric label="Signal score" value={pick.score+' / 100'}/>
      <Metric label="Scoring source categories" value={pick.coverage+' / 4'}/>
      <Metric label="Most recent signal" value={pick.latest}/>
    </div>
    <Panel title="Score breakdown" description={methodology}>
      <Table rows={pick.factors} rowKey={row=>row.source} defaultSort="points" columns={[
        {id:'source',label:'Source',value:row=>row.source},{id:'count',label:'Signals',value:row=>row.count},
        {id:'points',label:'Points',value:row=>row.points,render:row=>row.points+' / '+row.max}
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
    <PickResearch/>
    <p className="footnote">Each source has its own publication lag and coverage. Canadian listing symbols use .TO or .V where applicable. Scores measure agreement across disclosures and do not forecast stock returns.</p>
    <p className="footnote">Congress updated {torontoTime(data.updated)} · FDA {torontoTime(feeds.fda?.updated)} · Form 4 {torontoTime(feeds.form4?.updated)} · U.S. contracts {torontoTime(feeds.contracts?.updated)} · Canadian contracts {torontoTime(feeds.canada?.updated)}</p>
  </>
}
