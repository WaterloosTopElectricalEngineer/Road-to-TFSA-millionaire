import {days} from './model'

type AwardSignal={amount:number|null;date:string|null;agency:string|null}

export function contractPotential(awards:AwardSignal[],asOf:string){
  const funded=awards.filter(award=>award.amount!==null&&award.amount>0)
  const dollars=Math.max(0,awards.reduce((sum,award)=>sum+(award.amount??0),0))
  const latest=funded.flatMap(award=>award.date&&award.date<=asOf?[award.date]:[]).sort().at(-1)
  const age=latest?days(latest,asOf):null
  const agencies=new Set(funded.flatMap(award=>award.agency?[award.agency]:[])).size
  const factors=[
    {name:'Obligations',max:45,points:Math.round(45*Math.min(1,Math.log1p(dollars/100_000)/Math.log1p(100_000_000/100_000))),
      method:'Log scale, from $0 to $100 million in net obligations.'},
    {name:'Recency',max:25,points:age===null?0:Math.round(25*Math.max(0,1-age/30)),
      method:'Most recent funded award, with points declining over 30 days.'},
    {name:'Repeat awards',max:20,points:5*Math.min(4,funded.length),
      method:'Five points per funded award, up to four.'},
    {name:'Agency breadth',max:10,points:Math.round(10*Math.min(3,agencies)/3),
      method:'Points for distinct agencies that awarded funded contracts, up to three.'}
  ]
  return {factors,total:factors.reduce((sum,factor)=>sum+factor.points,0)}
}
