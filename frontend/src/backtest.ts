import {average, days, groups, sale} from './model'
import type {Snapshot} from './model'

export type Strategy = {
  capital:number; size:number; sizing:'cash'|'percent'; delay:number; hold:number; maxPositions:number; maxWeight:number;
  cost:number; slippage:number; start:string; end:string; members:string; tickers:string; exits:boolean;
  minExcess:string; minFrequency:string; benchmark:string;
}
export function standardStrategy(data:Snapshot,today:string):Strategy {
  return {capital:10000,size:500,sizing:'cash',delay:7,hold:21,maxPositions:20,maxWeight:100,
    cost:0,slippage:5,start:data.coverage?.[0]??today,end:data.pricingDate??today,members:'',tickers:'',exits:false,
    minExcess:'',minFrequency:'',benchmark:'SPY'}
}

type Position = {ticker:string; member:string; quantity:number; basis:number; scheduled:number; last:number; opened:string}
export function simulate(snapshot:Snapshot, options:Strategy) {
  if(snapshot.mode==='filing') throw Error('Backtesting requires observed availability. Filing dates can precede public release.')
  const {prices}=snapshot
  const spy=prices.SPY
  const benchmark=prices[options.benchmark]
  const settings=[options.capital,options.size,options.delay,options.hold,options.maxPositions,options.maxWeight,options.cost,options.slippage]
  if(settings.some(x=>!Number.isFinite(x))||options.capital<=0||options.size<=0||options.hold<1||!Number.isInteger(options.hold)
    ||options.maxPositions<1||!Number.isInteger(options.maxPositions)||options.delay<0||options.cost<0||options.slippage<0||options.slippage>=10000
    ||options.maxWeight<=0||options.maxWeight>100||options.start>options.end
    ||(options.sizing==='percent'&&options.size>100)||[options.minFrequency,options.minExcess].some(x=>x!==''&&!Number.isFinite(Number(x)))) throw Error('Check dates, sizing, limits and costs.')
  if(!spy||!benchmark) throw Error('Load adjusted stock prices and benchmark bars to run a backtest.')
  const sessions=Object.keys(spy).sort().filter(date=>date>=options.start&&date<=options.end)
  const first=sessions[0], last=sessions.at(-1)
  if(sessions.length<2||!last||!benchmark[first]||!benchmark[last]) throw Error('Select a date range with at least two aligned benchmark sessions.')
  const members=new Set(options.members.toLowerCase().split(',').map(x=>x.trim()).filter(Boolean))
  const tickers=new Set(options.tickers.toUpperCase().split(',').map(x=>x.trim()).filter(Boolean))
  const modeled=[...snapshot.trades,...(snapshot.history??[])]
  const eligibleTrades=modeled.filter(row=>row.asset==='ST'&&row.entry&&row.ticker&&(!members.size||members.has(row.member.toLowerCase())||members.has(row.name.toLowerCase()))&&(!tickers.size||tickers.has(row.ticker)))
  const signals=groups(eligibleTrades,row=>row.entry!)
  const histories=groups(modeled,row=>row.member)
  const copied=new Set<string>()
  const timely=(row:(typeof modeled)[number])=>days(row.trade,row.available)<=options.delay
  const curve:{date:string; Strategy:number; Benchmark:number|null}[]=[]
  const completed:{ticker:string; opened:string; closed:string; pnl:number; value:number}[]=[]
  let cash=options.capital,peak=cash,drawdown=0,fees=0,skipped=0,carried=0
  let positions:Position[]=[]
  const utilization:number[]=[]
  for(const [index,date] of sessions.entries()) {
    const available=(signals.get(date)??[]).filter(row=>!row.retired||row.retired>=date)
    const saleSignals=options.exits?available.filter(row=>sale(row)&&timely(row)):[]
    positions=positions.filter(position=>{
      const exit=position.scheduled<=index||saleSignals.some(row=>row.ticker===position.ticker&&row.member===position.member)
      if(exit) position.scheduled=index
      const opening=prices[position.ticker]?.[date]?.[0]
      if(!exit||opening==null) return true
      const gross=position.quantity*opening
      const spread=gross*options.slippage/10000
      const net=gross-spread-options.cost
      cash+=net
      fees+=spread+options.cost
      completed.push({ticker:position.ticker,opened:position.opened,closed:date,pnl:net-position.basis,value:100*(net/position.basis-1)})
      return false
    })
    const exits=new Set(saleSignals.map(row=>row.member+'/'+row.ticker))
    for(const signal of available.filter(row=>row.action==='Purchase'&&timely(row)).sort((a,b)=>a.filed.localeCompare(b.filed)||a.id.localeCompare(b.id))) {
      const ticker=signal.ticker!
      const key=signal.signalKey??signal.id
      if(copied.has(key)||exits.has(signal.member+'/'+ticker)) continue
      const history=(histories.get(signal.member)??[]).filter(row=>row.available<date&&row.entry!==date&&(!row.retired||row.retired>=date))
      if(options.minFrequency!=='') {
        const lastYear=history.filter(row=>days(row.available,date)<=365)
        if(lastYear.length/12<Number(options.minFrequency)) continue
      }
      if(options.minExcess!=='') {
        const samples=history.filter(row=>row.action==='Purchase'&&row.asset==='ST'&&row.horizons['21']?.date<date)
          .map(row=>row.horizons['21'].excess).filter((value):value is number=>value!==null)
        const excess=average(samples)
        if(samples.length<20||excess===null||excess<Number(options.minExcess)) continue
      }
      const opening=prices[ticker]?.[date]?.[0]
      if(!opening||positions.length>=options.maxPositions) {skipped++;continue}
      const mark=(p:Position)=>p.quantity*(prices[p.ticker]?.[date]?.[0]??p.last)
      const equity=cash+positions.reduce((total,p)=>total+mark(p),0)
      const exposure=positions.filter(p=>p.ticker===ticker).reduce((total,p)=>total+mark(p),0)
      const target=options.sizing==='cash'?options.size:equity*options.size/100
      const budget=Math.min(target,cash-(positions.length+1)*options.cost,equity*options.maxWeight/100-exposure)
      if(budget<=options.cost||index===sessions.length-1) {skipped++;continue}
      const adjusted=opening*(1+options.slippage/10000)
      const quantity=(budget-options.cost)/adjusted
      copied.add(key)
      cash-=budget
      fees+=quantity*(adjusted-opening)+options.cost
      positions.push({ticker,member:signal.member,quantity,basis:budget,scheduled:index+options.hold,last:opening,opened:date})
    }
    let marked=0
    for(const position of positions) {
      const closing=prices[position.ticker]?.[date]?.[1]
      if(closing===undefined) carried++
      else position.last=closing
      marked+=position.quantity*position.last
    }
    const value=cash+marked
    peak=Math.max(peak,value)
    drawdown=Math.max(drawdown,100*(1-value/peak))
    utilization.push(value>0?100*marked/value:0)
    curve.push({date,Strategy:value,Benchmark:benchmark[date]?options.capital*benchmark[date][1]/benchmark[first][0]:null})
  }
  const end=curve.at(-1)!.Strategy
  const benchmarkReturn=100*(benchmark[last][1]/benchmark[first][0]-1)
  const total=100*(end/options.capital-1)
  const daily=curve.slice(1).map((row,i)=>row.Strategy/curve[i].Strategy-1)
  const mean=average(daily)??0
  const sigma=daily.length>1?Math.sqrt(daily.reduce((a,b)=>a+(b-mean)**2,0)/(daily.length-1)):0
  const ranked=[...completed].sort((a,b)=>a.value-b.value)
  return {curve,end,total,benchmarkReturn,excess:total-benchmarkReturn, drawdown, fees, skipped,carried,open:positions.length,
    annualized:end>0&&days(first,last)>=30?100*((end/options.capital)**(365.25/days(first,last))-1):null,
    sharpe:sigma>0&&daily.length>=30?Math.sqrt(252)*mean/sigma:null, completed, pnl:end-options.capital,
    win:completed.length?100*completed.filter(row=>row.pnl>0).length/completed.length:null,
    average:average(completed.map(row=>row.value)),best:ranked.at(-1),worst:ranked[0],utilization:average(utilization)}
}
