const secHeaders={'User-Agent':'Road to TFSA Millionaire https://github.com/WaterloosTopElectricalEngineer/Road-to-TFSA-millionaire'}
const secJson=async url=>{
  const response=await fetch(url,{headers:secHeaders,signal:AbortSignal.timeout(3500)})
  return response.ok?response.json():null
}
let issuers
const industries=new Map()

export const text=value=>String(value??'').replace(/[\r\n<>*_~`|]/g,' ').trim().slice(0,180)

async function industry(ticker,cik){
  if(!cik){
    if(!ticker||/\.(TO|V)$/.test(ticker)) return ''
    issuers??=secJson('https://www.sec.gov/files/company_tickers.json')
      .then(data=>new Map(Object.values(data??{}).map(row=>[row.ticker,String(row.cik_str)]))).catch(()=>new Map())
    cik=(await issuers).get(ticker)
  }
  if(!/^\d{1,10}$/.test(cik??'')) return ''
  const key=cik.padStart(10,'0')
  if(!industries.has(key)) industries.set(key,secJson('https://data.sec.gov/submissions/CIK'+key+'.json')
    .then(data=>text(data?.sicDescription)).catch(()=>''))
  return industries.get(key)
}

export async function stockDescription(company,tickers,{cik,activity}={}){
  const sector=await industry(tickers[0],cik)
  return [text(company)||tickers.join(', '),sector||text(activity)||'Publicly traded issuer'].join(' · ')
}

export function potential(section,row,pick){
  let view
  switch(section){
    case 'form4':
      view=row.planned?'Limited signal. The filing identifies a prearranged trading plan, which weakens the timing signal.'
        :'Promising insider signal. The reported purchase puts insider capital at risk. Check valuation and whether other insiders are buying.'
      break
    case 'fda':
      view=row.kind==='Efficacy supplement'?'Moderate potential. An expanded use can grow sales if it reaches enough new patients. Check market size and reimbursement.'
        :'Promising catalyst. An original approval clears a commercialization hurdle. Upside depends on sales, competition and how much the market expected the approval.'
      break
    case 'contracts':
      view='Worth watching. A first recorded federal award can open a new customer channel. The stock impact depends on the award’s size relative to revenue and the margin on the work.'
      break
    case 'congress':
      view=row.delay>=30?'Weak standalone signal. The trade was reported '+row.delay+' days later, so much of any move may already have happened.'
        :'Weak standalone signal. The disclosed range signals size, while the filing gives little evidence about why the member bought or what the company is worth.'
      break
    case 'picks':
      view=pick.coverage>=3?'Promising research candidate. Evidence spans '+pick.coverage+' sections. Review valuation and whether the catalysts can materially affect earnings.'
        :'Worth watching. Two sections support the pick. Check which catalyst could materially affect earnings and whether the price already reflects it.'
      break
  }
  return view+(section!=='picks'&&pick?.coverage>=2
    ?' Ultimate Picks for '+pick.ticker+': '+pick.score+'/100 across '+pick.coverage+' sections.'
    :'')
}

const alertColors={
  'SEC Form 4':0x526cde,
  'FDA Approvals':0x21896d,
  'Government Contracts':0xb66b25,
  'Congressional Trades':0x8662c0,
  'The Ultimate Picks':0xc19036
}

const ownershipNumber=new Intl.NumberFormat('en-US',{maximumFractionDigits:6})
const ownershipValue=value=>value>0&&value<0.000001?'<0.000001':ownershipNumber.format(value)

export function ownershipSummary(estimate){
  if(!Number.isFinite(estimate?.after)||!Number.isFinite(estimate?.change))
    return 'Ownership estimate unavailable from the filing and issuer share count.'
  const change=estimate.change
  return '**After purchase:** '+ownershipValue(estimate.after)+'%\n'+
    '**Increase:** '+(change>0?'+':'')+ownershipValue(change)+' percentage points\n'+
    'Estimate for the position reported on this filing line.'
}

const stockChangeNumber=new Intl.NumberFormat('en-US',{maximumFractionDigits:2,signDisplay:'exceptZero'})

export function stockChangeSummary(move){
  if(!Number.isFinite(move?.value)||!move.start||!move.end)
    return 'Comparable closing prices are unavailable.'
  return '**'+stockChangeNumber.format(move.value)+'%** · '+move.start+' to '+move.end+'\nSplit-adjusted closing prices.'
}

export function alertCard({label,tickers,description,reason,assessment,url,ownership,stockChange}){
  return {
    author:{name:label},
    title:tickers.map(text).filter(Boolean).join(' · ').slice(0,256)||'Stock alert',
    url,
    color:alertColors[label],
    description:description.slice(0,360),
    fields:[
      {name:'Why it triggered',value:reason.slice(0,650)},
      ...(ownership?[{name:'Reported ownership',value:ownership}]:[]),
      ...(stockChange?[{name:'Stock change since purchase',value:stockChange}]:[]),
      {name:'Potential',value:assessment.slice(0,450)}
    ]
  }
}
