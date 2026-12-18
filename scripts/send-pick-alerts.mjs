import {pathToFileURL} from 'node:url'
import {mkdir,readFile,rename,writeFile} from 'node:fs/promises'
import {alertCard,ownershipSummary,potential,stockChangeSummary,stockDescription,text} from './alert-analysis.mjs'
import {companyName,hasPriorAward} from './contract-history.mjs'
import {companyKey} from '../frontend/src/model.ts'
import {rankPicks} from '../frontend/src/pick-ranking.ts'

const LIVE = 'https://waterloostopelectricalengineer.github.io/Road-to-TFSA-millionaire/'
const DIRECTORY = 'frontend/public/data'
const STATE = 'data/cache/pick-alerts.json'
const MAX_PER_RUN = 5
// Three bounded cards fit within Discord’s 6,000-character embed limit.
const MAX_CARDS_PER_MESSAGE = 3

async function read(path){
  try{return JSON.parse(await readFile(path,'utf8'))}
  catch(error){if(error.code==='ENOENT') return null;throw error}
}

async function send(webhook,payload){
  const content=['@everyone',process.env.DISCORD_ALERT_GREETING?.trim(),payload.content].filter(Boolean).join('\n')
  for(let attempt=0;attempt<5;attempt++){
    let response
    try{
      response=await fetch(webhook,{
        method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({...payload,content,allowed_mentions:{parse:['everyone']}})
      })
    }catch{
      throw Error('Discord delivery failed')
    }
    if(response.ok) return
    if(response.status!==429||attempt===4) throw Error('Discord delivery failed ('+response.status+')')
    const body=await response.json().catch(()=>null)
    const delay=Number(body?.retry_after??response.headers.get('Retry-After')??2)
    if(!Number.isFinite(delay)||delay<0||delay>60) throw Error('Discord rate limit requires a later retry')
    await new Promise(resolve=>setTimeout(resolve,Math.ceil(delay*1000)+250))
  }
}

async function save(state){
  await mkdir('data/cache',{recursive:true})
  await writeFile(STATE+'.tmp',JSON.stringify(state))
  await rename(STATE+'.tmp',STATE)
}

const usd=value=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:2}).format(value)
const link=(feed,id)=>LIVE+'#/'+feed+(id?'/'+encodeURIComponent(id):'')

const healthy=feed=>feed?.updated&&!feed.error&&feed.status!=='failed'
const tickerParts=value=>value.split(',').map(ticker=>ticker.trim()).filter(Boolean)
const awardTickers=row=>row.tickers.map(ticker=>ticker+(row.exchange==='TSX'?'.TO':row.exchange==='TSXV'?'.V':''))
const owners=row=>text(row.owners?.map(owner=>[owner.name,owner.role].filter(Boolean).join(' — ')).join(', '))

async function describeEvent(section,row,picks,moves){
  let label,tickers,reason,url,activity
  switch(section){
    case 'form4':
      label='SEC Form 4'
      tickers=[row.ticker]
      reason=(owners(row)||'A reporting insider')+' disclosed a '+usd(row.amount)+' purchase on '+row.date+', meeting the US$100,000 minimum.'
      url=link('form4',row.id)
      break
    case 'fda':
      label='FDA Approvals'
      tickers=tickerParts(row.ticker)
      reason='FDA recorded '+text(row.kind||'an approval')+' for '+text(row.title)+' on '+row.date+'.'
      activity='Drug sponsor for '+row.title
      url=link('fda',row.id)
      break
    case 'congress':
      label='Congressional Trades'
      tickers=[row.ticker]
      reason=text(row.name)+' disclosed a purchase of '+usd(row.low)+(row.high==null?'+':'–'+usd(row.high))+
        ' on '+row.filed+'. The disclosed minimum is at least US$100,000.'
      url=link('trade',row.id)
      break
    case 'contracts': {
      label='Government Contracts'
      tickers=awardTickers(row)
      const amount=Number.isFinite(row.amount)?' for '+(row.currency??'USD')+' '+usd(row.amount):''
      reason=text(row.agency||row.country||'U.S. federal agency')+' recorded an award'+amount+' on '+row.date+
        '. No earlier award surfaced in the U.S. and Canadian federal sources searched.'+
        (row.description?' Award: '+text(row.description):'')
      activity=row.industry||row.description
      url=link('contracts',companyKey(row))
      break
    }
  }
  const description=await stockDescription(row.company,tickers,{cik:row.issuerCik,activity})
  const pick=tickers.map(ticker=>picks.get(ticker)).filter(Boolean).sort((a,b)=>b.score-a.score)[0]
  return alertCard({label,tickers,description,reason,assessment:potential(section,row,pick),url,
    ownership:section==='form4'?ownershipSummary(row.ownershipEstimate):undefined,
    stockChange:section==='form4'?stockChangeSummary(moves?.find(move=>move.ticker===row.ticker)):undefined})
}

const disclosureDate=row=>(row.publication??row.filed)?.slice(0,10)
const alertDate=(section,row)=>section==='form4'?row.filed:section==='congress'?disclosureDate(row):row.date

export async function eventAlerts(webhook,state,[congress,us,ca,fda,form4],picks,recent,catchUp,{
  matches=()=>true,persist=save,log=console.log,deliver=(entries)=>send(webhook,{embeds:entries.map(entry=>entry.card)})
}={}){
  const contracts=[us,ca].filter(healthy).flatMap(feed=>feed.awards??[])
  const eventFeeds=[
    ['form4',form4,form4?.items?.filter(row=>row.amount>=100000).map(row=>({
      id:[row.accession,row.ticker,row.date,row.shares,row.price,row.following].join('|'),row
    }))],
    ['fda',fda,fda?.items?.map(row=>({id:row.id,row}))],
    ['congress',congress,congress?.trades?.filter(row=>row.action==='Purchase'&&row.asset==='ST'&&row.ticker&&row.low>=100000).map(row=>({
      id:row.signalKey??row.id,row
    }))],
    ['contracts',healthy(us)&&healthy(ca)?us:null,contracts.filter(row=>row.tickers?.length&&row.match==='Recipient'&&
      /^\d{4}-\d{2}-\d{2}$/.test(row.date)&&(!row.country||row.contractType==='Contract')).map(row=>({id:row.id,row}))]
  ]
  state.events??={}
  state.sentEvents??={}
  state.firstAwardTickers??=[]
  const firstAwardTickers=new Set(state.firstAwardTickers)
  const historyChecks=new Map()
  for(const [name,feed,entries] of eventFeeds){
    if(!healthy(feed)||!entries) continue
    const unique=[...new Map(entries.filter(entry=>matches(name,entry.row)).map(entry=>[entry.id,entry])).values()]
    if(!catchUp&&!Object.hasOwn(state.events,name)){
      state.events[name]=unique.map(entry=>entry.id)
      await persist(state)
      log('Initialized '+name+' alerts from '+unique.length+' existing records')
      continue
    }
    const seen=new Set(state.events[name])
    const delivered=new Set(state.sentEvents[name])
    const pending=unique.filter(entry=>recent(alertDate(name,entry.row))&&
      !delivered.has(entry.id)&&(catchUp||!seen.has(entry.id)))
    let sent=0
    let batch=[]
    async function flush(){
      if(!batch.length) return
      await deliver(batch,name)
      for(const entry of batch){
        seen.add(entry.id)
        delivered.add(entry.id)
      }
      state.sentEvents[name]=[...delivered]
      state.events[name]=[...seen]
      state.firstAwardTickers=[...firstAwardTickers]
      await persist(state)
      sent+=batch.length
      batch=[]
    }
    for(const entry of pending){
      const award=name==='contracts'?entry.row:null
      if(award){
        const vendor=companyName(award.company)
        if(!vendor||award.tickers.some(ticker=>firstAwardTickers.has(ticker))||contracts.some(row=>row.date&&row.date<award.date&&
          (row.tickers?.some(ticker=>award.tickers.includes(ticker))||companyName(row.company).toLowerCase()===vendor.toLowerCase()))){
          seen.add(entry.id)
          continue
        }
        const key=vendor.toLowerCase()+'|'+award.date
        if(!historyChecks.has(key)) historyChecks.set(key,await hasPriorAward(vendor,award.date).catch(()=>null))
        const prior=historyChecks.get(key)
        if(prior===null){
          log('Contract history unavailable for '+text(vendor)+'; will retry')
          continue
        }
        if(prior){seen.add(entry.id);continue}
        for(const ticker of award.tickers) firstAwardTickers.add(ticker)
        const card=await describeEvent(name,entry.row,picks,congress?.form4Returns?.[entry.row.id])
        batch.push({...entry,card})
        await flush()
        continue
      }
      const card=await describeEvent(name,entry.row,picks,congress?.form4Returns?.[entry.row.id])
      if(batch.length===MAX_CARDS_PER_MESSAGE) await flush()
      batch.push({...entry,card})
    }
    await flush()
    state.events[name]=[...seen]
    await persist(state)
    log('Sent '+sent+' '+name+' event alerts')
  }
}

export async function publishedFeed(file){
  const response=await fetch(LIVE+'data/'+file,{cache:'no-store',signal:AbortSignal.timeout(15000)})
  if(!response.ok) throw Error('Published snapshot unavailable: '+file)
  if(!file.endsWith('.gz')) return response.json()
  return new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).json()
}

async function sendRecentTest(webhook){
  const [congress,form4,fda]=await Promise.allSettled(
    ['snapshot.json.gz','form4.json','fda.json'].map(file=>publishedFeed(file)))
  const candidates=[]
  if(healthy(congress.value)){
    for(const row of congress.value.trades){
      if(row.action==='Purchase'&&row.asset==='ST'&&row.ticker&&row.low>=100000)
        candidates.push({section:'congress',row,date:disclosureDate(row)})
    }
  }
  if(healthy(form4.value)){
    for(const row of form4.value.items){
      if(row.amount>=100000) candidates.push({section:'form4',row,date:row.filed})
    }
  }
  if(healthy(fda.value)){
    for(const row of fda.value.items) candidates.push({section:'fda',row,date:row.date})
  }
  const latest=candidates.filter(candidate=>candidate.date).sort((a,b)=>b.date.localeCompare(a.date))[0]
  if(!latest) throw Error('No qualifying event in the available published snapshots')
  const card=await describeEvent(latest.section,latest.row,new Map(),congress.value?.form4Returns?.[latest.row.id])
  await send(webhook,{content:'**TEST — Published market data**',embeds:[card]})
  console.log('Discord accepted a published-data test: '+latest.section+' · '+card.title+' · '+latest.date)
}

async function main(){
  const testMode=['PICKS_TEST_ALERT','PICKS_TEST_EVENTS','PICKS_TEST_LIVE'].some(key=>process.env[key]==='true')
  const liveWebhook=process.env.PICKS_DISCORD_WEBHOOK
  const webhook=testMode?process.env.PICKS_DISCORD_TEST_WEBHOOK:liveWebhook
  if(!webhook){
    if(testMode) throw Error('Set the PICKS_DISCORD_TEST_WEBHOOK repository secret for the test channel first')
    console.log('Ultimate Picks alerts are disabled')
    return
  }
  const webhookId=url=>/^https:\/\/discord\.com\/api\/webhooks\/(\d+)\/[\w-]+$/.exec(url)?.[1]
  if(!webhookId(webhook)) throw Error('Discord webhook URL has an unexpected format')
  if(testMode&&webhookId(webhook)===webhookId(liveWebhook)) throw Error('The test webhook must be different from the genuine alert webhook')
  if(process.env.PICKS_TEST_LIVE==='true'){
    await sendRecentTest(webhook)
    return
  }
  if(process.env.PICKS_TEST_EVENTS==='true'){
    const company='Example Public Company'
    const date='2026-01-12'
    const samples=[
      ['form4',{company,ticker:'EXAMPLE',date,amount:125000,ownershipEstimate:{after:2.48,change:0.06},owners:[{name:'Example Director',role:'Director'}]}],
      ['fda',{company,ticker:'EXAMPLE',date,kind:'Original approval',title:'Example Therapy'}],
      ['contracts',{company,tickers:['EXAMPLE'],date,country:'Canada',exchange:'TSX',currency:'CAD',amount:500000,
        industry:'Industrial equipment',description:'Example equipment award'}],
      ['congress',{company,ticker:'EXAMPLE',filed:date,name:'Example Member',low:100000,high:250000,delay:35}]
    ]
    for(const [section,row] of samples){
      await send(webhook,{content:'**TEST — Sample data**',embeds:[await describeEvent(section,row,new Map(),section==='form4'?[{ticker:row.ticker,value:4.25,start:date,end:'2026-01-15'}]:undefined)]})
      console.log('Discord accepted test alert: '+section)
    }
    return
  }
  if(process.env.PICKS_TEST_ALERT==='true'){
    await send(webhook,{content:'✅ **Road to TFSA Millionaire** · Ultimate Picks phone alerts are connected.\n<'+LIVE+'#/picks>'})
    console.log('Sent test notification')
    return
  }
  const files=['snapshot','contracts','canadian-contracts','fda','form4']
  const snapshots=await Promise.all(files.map(file=>read(DIRECTORY+'/'+file+'.json')))
  const state=await read(STATE)??{}
  const [congress,contracts,canada,fda,form4]=snapshots
  const today=new Date().toLocaleDateString('en-CA',{timeZone:'America/Toronto'})
  const firstDate=new Date(Date.parse(today)-2*86400000).toISOString().slice(0,10)
  const recent=date=>/^\d{4}-\d{2}-\d{2}$/.test(date??'')&&date>=firstDate&&date<=today
  const catchUp=process.env.PICKS_CATCH_UP==='true'
  console.log('Live Discord alert window: '+firstDate+' through '+today+' (Toronto)')
  const ranking=rankPicks(healthy(congress)?congress:{trades:[]},
    {contracts:healthy(contracts)?contracts:undefined,canada:healthy(canada)?canada:undefined,
      fda:healthy(fda)?fda:undefined,form4:healthy(form4)?form4:undefined},today)
  await eventAlerts(webhook,state,snapshots,new Map(ranking.map(pick=>[pick.ticker,pick])),recent,catchUp)
  if(snapshots.some(snapshot=>!snapshot?.updated||snapshot.error||snapshot.status==='failed')){
    console.log('Skipped Ultimate Picks alerts because at least one snapshot is unavailable')
    return
  }
  const minScore=Number(process.env.PICKS_MIN_SCORE||0)
  if(!Number.isInteger(minScore)||minScore<0||minScore>100) throw Error('PICKS_MIN_SCORE must be a whole number from 0 to 100')
  const picks=ranking
    .filter(pick=>pick.score>=minScore&&pick.coverage>=2&&recent(pick.latest))
  const previous=new Set(state.notified??[])
  const pending=picks.filter(pick=>!previous.has(pick.ticker)).slice(0,MAX_PER_RUN)
  const confirmed=new Set(previous)
  for(const pick of pending){
    const evidence=pick.factors.filter(factor=>factor.points>0).map(factor=>factor.source+' '+factor.points).join(' · ')
    const tickers=[pick.ticker]
    const description=await stockDescription(pick.company,tickers,{activity:pick.signals[0]?.label})
    await send(webhook,{embeds:[alertCard({label:'The Ultimate Picks',tickers,description,
      reason:pick.score+'/100 with evidence from '+pick.coverage+' sections · '+evidence,
      assessment:potential('picks',null,pick),url:link('picks',pick.ticker)})]})
    confirmed.add(pick.ticker)
    await save({...state,notified:[...confirmed]})
  }
  const notified=picks.filter(pick=>confirmed.has(pick.ticker)).map(pick=>pick.ticker)
  await save({...state,notified})
  console.log('Ultimate Picks alerts sent for '+pending.length+' qualifying tickers')
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) await main().catch(error=>{
  console.error(error.message)
  process.exitCode=1
})
