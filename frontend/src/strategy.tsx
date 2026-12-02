import {useState} from 'react'
import {Play} from 'lucide-react'
import type {Snapshot} from './model'
import {currency,number,percent} from './model'
import {Chart,Empty,Metric,Panel,Table} from './components'
import {Field,Heading} from './research'
import {colors} from './overview'
import {simulate,standardStrategy} from './backtest'
import type {Strategy} from './backtest'

const numeric:[keyof Strategy,string,number][]=[
  ['capital','Starting balance ($)',1],['size','Amount per trade ($ or %)',0.01],['delay','Maximum delay to signal (days)',0],
  ['hold','Holding period (sessions)',1],['maxPositions','Maximum concurrent positions',1],['maxWeight','Maximum symbol weight (%)',0.01],
  ['cost','Fixed cost per side ($)',0],['slippage','Spread and slippage per side (bps)',0]
]
export function Backtester({data,today}:{data:Snapshot;today:string}) {
  const [options,setOptions]=useState<Strategy>(()=>standardStrategy(data,today))
  const [result,setResult]=useState<ReturnType<typeof simulate>|null>(null)
  const [error,setError]=useState('')
  const [dirty,setDirty]=useState(false)
  function edit<K extends keyof Strategy>(key:K,value:Strategy[K]){
    setOptions({...options,[key]:value})
    setDirty(true)
  }
  function run(e:React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    try{setResult(simulate(data,options));setError('');setDirty(false)}catch(e){setResult(null);setError(e instanceof Error?e.message:'Unable to run strategy.')}
  }
  return <><Heading title="Strategy Backtester" description="Simulate copying publicly observable congressional trades with configurable costs and capital limits."/>
    {data.mode==='filing'&&<div className="notice">This snapshot uses filing dates as a proxy where publication is unknown. Switch to observed availability to run a backtest.</div>}
    <Panel title="Strategy configuration" description="Purchase signals enter at the first market-session open after model availability.">
      <form onSubmit={run}><div className="fields">
        {numeric.map(([key,label,min])=><Field key={key} label={label}><input type="number" step={['hold','delay','maxPositions'].includes(key)?1:'any'} min={min} value={Number.isNaN(options[key])?'':String(options[key])} onChange={e=>edit(key,e.target.valueAsNumber)} required/></Field>)}
        <Field label="Sizing"><select value={options.sizing} onChange={e=>edit('sizing',e.target.value==='percent'?'percent':'cash')}><option value="cash">Fixed dollars</option><option value="percent">Percent of equity</option></select></Field>
        <Field label="Benchmark"><select value={options.benchmark} onChange={e=>edit('benchmark',e.target.value)}>{['SPY',...Object.keys(data.prices).filter(x=>x!=='SPY').sort()].map(x=><option key={x}>{x}</option>)}</select></Field>
        <Field label="Start"><input type="date" value={options.start} onChange={e=>edit('start',e.target.value)} required/></Field>
        <Field label="End"><input type="date" value={options.end} onChange={e=>edit('end',e.target.value)} required/></Field>
        <Field label="Members (comma separated)"><input placeholder="Full name or ID" value={options.members} onChange={e=>edit('members',e.target.value)}/></Field>
        <Field label="Tickers (comma separated)"><input placeholder="Any equity" value={options.tickers} onChange={e=>edit('tickers',e.target.value)}/></Field>
        <Field label="Minimum prior 21-session excess (pp)"><input type="number" step="any" value={options.minExcess} onChange={e=>edit('minExcess',e.target.value)}/></Field>
        <Field label="Minimum prior trades per month"><input type="number" step="any" min="0" value={options.minFrequency} onChange={e=>edit('minFrequency',e.target.value)}/></Field>
        <label className="check"><input type="checkbox" checked={options.exits} onChange={e=>edit('exits',e.target.checked)}/> Exit on disclosed sale</label>
      </div><div className="toolbar"><button className="button primary"><Play size={15}/> Run backtest</button>{dirty&&result&&<span>Configuration changed. Run again to refresh results.</span>}</div></form>
    </Panel>
    {error&&<div role="alert" className="notice">{error}</div>}
    {result?<><div className="metrics">
      <Metric label="Ending equity" value={currency(result.end,2)} detail={currency(result.pnl,2)+' profit / loss'}/>
      <Metric label="Total return" value={percent(result.total)} detail={percent(result.annualized)+' annualized'} />
      <Metric label="Benchmark return" value={percent(result.benchmarkReturn)} detail={percent(result.excess,' pp')+' excess'}/>
      <Metric label="Maximum drawdown" value={number(result.drawdown,2)+'%'} detail={'Sharpe '+number(result.sharpe,2)}/>
      <Metric label="Completed trades" value={result.completed.length} detail={result.open+' marked open at end'}/>
      <Metric label="Win rate" value={percent(result.win)} detail={percent(result.average)+' average trade return'}/>
      <Metric label="Capital utilization" value={percent(result.utilization)} detail={result.skipped+' skipped signals'}/>
      <Metric label="Execution costs" value={currency(result.fees,2)} detail={result.carried+' carried-forward marks'}/>
    </div><Panel title="Portfolio equity" description="Daily strategy equity against a fully invested benchmark"><Chart data={result.curve} series={[{key:'Strategy',color:colors.green,kind:'line'},{key:'Benchmark',color:colors.violet,kind:'line'}]} format={value=>currency(value)}/></Panel>
    <Panel title="Completed trades" description={result.best&&result.worst?'Best '+result.best.ticker+' '+percent(result.best.value)+' · Worst '+result.worst.ticker+' '+percent(result.worst.value):undefined}><Table rows={result.completed.map((r,i)=>({...r,i}))} columns={[{id:'ticker',label:'Symbol',value:r=>r.ticker},{id:'opened',label:'Opened',value:r=>r.opened},{id:'closed',label:'Closed',value:r=>r.closed},{id:'pnl',label:'Net P&L',value:r=>r.pnl,render:r=>currency(r.pnl,2)},{id:'return',label:'Return',value:r=>r.value,render:r=>percent(r.value)}]} rowKey={r=>String(r.i)} defaultSort="closed" empty="This run completed no trades."/></Panel></>:<Panel title="Portfolio equity"><Empty>{data.prices.SPY?'Run a backtest to calculate an equity curve.':'Configure authorized daily stock and SPY prices to enable backtesting.'}</Empty></Panel>}
    <p className="footnote">Cash is unlevered. Signals without exact entry bars are skipped. Open positions at the end are marked at their latest available close. Frequency uses disclosures from the prior 365 days. Return eligibility uses at least 20 purchase observations that matured before the signal session.</p>
  </>
}
