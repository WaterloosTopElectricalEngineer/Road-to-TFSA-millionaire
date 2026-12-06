import {companyKey,days,groups,href} from './model.ts'
import type {Snapshot} from './model.ts'
import type {ContractSnapshot} from './contracts'
import type {MarketSnapshot} from './market-events'

export const categories=['Congress','Government contracts','FDA approvals','Form 4 purchases'] as const
type Category=(typeof categories)[number]
type Signal={id:string;ticker:string;company:string;date:string;source:Category;label:string;link:string;quality:number}
export type Feeds={contracts?:ContractSnapshot;canada?:ContractSnapshot;fda?:MarketSnapshot;form4?:MarketSnapshot}
export type Pick={ticker:string;company:string;score:number;latest:string;coverage:number;signals:Signal[];factors:{source:Category;points:number;count:number;max:number}[]}

export const research = {
  'Congress':{max:5,halfLife:14,summary:'Congressional purchases receive the lowest weight. A broad study of 2012–2023 trades found little evidence of systematic outperformance. Longer filing delays reduce the score further.',paper:'https://www.nber.org/papers/w35041',citation:'Chen & Sacerdote, Capital in the Capitol'},
  'Government contracts':{max:20,halfLife:45,summary:'Procurement research finds that contract size can be informative. Larger reported awards receive more weight, while award value alone provides limited evidence about profit or materiality to the issuer.',paper:'https://www.sciencedirect.com/science/article/pii/S0165176525001727',citation:'Trading on government contracts'},
  'FDA approvals':{max:35,halfLife:10,summary:'FDA approvals can move prices around announcement, but the effect is uneven and sensitive to timing. Original approvals receive full credit and efficacy supplements receive half credit. The score fades quickly.',paper:'https://www.sciencedirect.com/science/article/pii/S0165176518302477',citation:'FDA approval announcements and event timing'},
  'Form 4 purchases':{max:40,halfLife:30,summary:'Insider purchases have stronger historical directional evidence. Research also finds that routine insider trades are less informative, so reported 10b5-1 plan purchases receive half credit.',paper:'https://www.nber.org/papers/w16454',citation:'Cohen, Malloy & Pomorski, Decoding Inside Information'},
} as const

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
         source:'Congress',quality:2**(-Math.max(0,trade.delay??0)/30),label:trade.name+' reported a purchase',link:href('members',trade.member)})
  }
  for(const row of [...(feeds.contracts?.awards??[]),...(feeds.canada?.awards??[])]){
    if(!row.date||row.amount===null||row.amount<=0) continue
    for(const ticker of row.tickers){
      // Keep distinct listings distinct when issuer identity has not been cross-verified.
      const listed=row.exchange==='TSX'?ticker+'.TO':row.exchange==='TSXV'?ticker+'.V':ticker
      add({id:row.id,ticker:listed,company:row.match==='Reported parent'?row.parent??row.company:row.company,date:row.date,
           source:'Government contracts',quality:Math.min(1,0.35+0.65*Math.log1p(row.amount/100_000)/Math.log1p(100_000_000/100_000)),label:row.agency??row.award,link:href('contracts',companyKey(row))})
    }
  }
  for(const event of feeds.fda?.items??[]){
    for(const ticker of event.ticker.split(',').map(value=>value.trim())){
      add({id:(event.application??event.id)+'/'+event.date,ticker,company:event.company,date:event.date,
           source:'FDA approvals',quality:event.kind==='Efficacy supplement'?0.5:1,label:event.title,link:href('fda',event.id)})
    }
  }
  for(const event of feeds.form4?.items??[]){
    if(!event.filed) continue
    add({id:event.accession??event.id,ticker:event.ticker,company:event.company,date:event.filed,source:'Form 4 purchases',quality:event.planned?0.5:1,
         label:event.owners?.map(owner=>owner.name).join(', ')||event.title,link:href('form4',event.id)})
  }
  return [...groups(signals,signal=>signal.ticker).entries()].map(([ticker,rows])=>{
    const deduped=[...new Map(rows.map(row=>[row.source+'/'+row.id,row])).values()]
      .sort((a,b)=>b.date.localeCompare(a.date))
    const factors=categories.map(source=>{
      const evidence=deduped.filter(row=>row.source===source)
      const {max,halfLife}=research[source]
      const strongest=evidence.map(row=>row.quality*2**(-days(row.date,today)/halfLife)).sort((a,b)=>b-a).slice(0,3)
      const weighted=strongest.reduce((total,value,index)=>total+value*[0.65,0.25,0.10][index],0)
      return {source,max,count:evidence.length,points:Math.round(max*weighted)}
    })
    return {ticker,company:deduped[0].company,latest:deduped[0].date,signals:deduped,factors,
            coverage:factors.filter(factor=>factor.points>0).length,score:factors.reduce((total,factor)=>total+factor.points,0)}
  }).sort((a,b)=>b.score-a.score||b.coverage-a.coverage||b.latest.localeCompare(a.latest)||a.ticker.localeCompare(b.ticker))
}

