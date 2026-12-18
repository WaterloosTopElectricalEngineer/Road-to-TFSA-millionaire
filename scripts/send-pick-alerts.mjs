import {mkdir,readFile,rename,writeFile} from 'node:fs/promises'
import {companyName,hasPriorAward} from './contract-history.mjs'
import {rankPicks} from '../frontend/src/pick-ranking.ts'

const LIVE = 'https://waterloostopelectricalengineer.github.io/Road-to-TFSA-millionaire/'
const DIRECTORY = 'frontend/public/data'
const STATE = 'data/cache/pick-alerts.json'
const MAX_PER_RUN = 5

async function read(path){
  try{return JSON.parse(await readFile(path,'utf8'))}
  catch(error){if(error.code==='ENOENT') return null;throw error}
}

async function send(webhook,content){
  try{
    const response=await fetch(webhook,{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({content,allowed_mentions:{parse:[]}})
    })
    if(!response.ok) throw Error('Discord delivery failed ('+response.status+')')
  }catch(error){
    if(error.message.startsWith('Discord delivery failed (')) throw error
    throw Error('Discord delivery failed')
  }
}

async function save(state){
  await mkdir('data/cache',{recursive:true})
  await writeFile(STATE+'.tmp',JSON.stringify(state))
  await rename(STATE+'.tmp',STATE)
}

const usd=value=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:2}).format(value)
const text=value=>String(value??'').replace(/[\r\n<>*_~`|]/g,' ').trim().slice(0,180)
const link=(feed,id)=>'<'+LIVE+'#/'+feed+(id?'/'+encodeURIComponent(id):'')+'>'

async function eventAlerts(webhook,state,[congress,us,ca,fda,form4]){
  const healthy=feed=>feed?.updated&&!feed.error&&feed.status!=='failed'
  const contracts=[us,ca].filter(healthy).flatMap(feed=>feed.awards??[])
  const eventFeeds=[
    ['form4',form4,form4?.items?.filter(row=>row.amount>=100000).map(row=>({
      id:[row.accession,row.ticker,row.date,row.shares,row.price,row.following].join('|'),
      message:'**SEC Form 4 purchase** · '+text(row.ticker)+' · '+usd(row.amount)+' · '+row.date+'\n'+
        text(row.owners?.map(owner=>[owner.name,owner.role].filter(Boolean).join(' — ')).join(', '))+'\n'+link('form4',row.id)
    }))],
    ['fda',fda,fda?.items?.map(row=>({id:row.id,
      message:'**FDA approval** · '+text(row.ticker)+' · '+text(row.title)+' · '+row.date+'\n'+link('fda',row.id)
    }))],
    ['congress',congress,congress?.trades?.filter(row=>row.action==='Purchase'&&row.asset==='ST'&&row.ticker&&row.low>=100000).map(row=>({
      id:row.signalKey??row.id,message:'**Congressional stock purchase** · '+text(row.ticker)+' · '+usd(row.low)+
        (row.high==null?'+':'–'+usd(row.high))+' · '+text(row.name)+' · disclosed '+row.filed+'\n'+link('trade',row.id)
    }))],
    ['contracts',healthy(us)&&healthy(ca)?us:null,contracts.filter(row=>row.tickers?.length&&row.match==='Recipient'&&
      /^\d{4}-\d{2}-\d{2}$/.test(row.date)&&(!row.country||row.contractType==='Contract')).map(row=>({
        id:row.id,award:row,message:'**First federal contract found** · '+text(row.tickers.join(', '))+' · '+text(row.company)+
          ' · '+(row.country??'United States')+' · '+row.date+'\n'+text(row.description)+'\n'+link('contracts')
      }))]
  ]
  state.events??={}
  state.firstAwardTickers??=[]
  const firstAwardTickers=new Set(state.firstAwardTickers)
  const historyChecks=new Map()
  for(const [name,feed,entries] of eventFeeds){
    if(!healthy(feed)||!entries) continue
    const unique=[...new Map(entries.map(entry=>[entry.id,entry])).values()]
    if(!Object.hasOwn(state.events,name)){
      state.events[name]=unique.map(entry=>entry.id)
      await save(state)
      console.log('Initialized '+name+' alerts from '+unique.length+' existing records')
      continue
    }
    const seen=new Set(state.events[name])
    const pending=unique.filter(entry=>!seen.has(entry.id))
    let sent=0
    let batch=[]
    async function flush(){
      if(!batch.length) return
      await send(webhook,batch.map(entry=>entry.message).join('\n\n'))
      for(const entry of batch) seen.add(entry.id)
      state.events[name]=[...seen]
      state.firstAwardTickers=[...firstAwardTickers]
      await save(state)
      sent+=batch.length
      batch=[]
    }
    for(const entry of pending){
      const award=entry.award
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
          console.log('Contract history unavailable for '+text(vendor)+'; will retry')
          continue
        }
        if(prior){seen.add(entry.id);continue}
        for(const ticker of award.tickers) firstAwardTickers.add(ticker)
        batch.push(entry)
        await flush()
        continue
      }
      if(batch.reduce((length,item)=>length+item.message.length+2,0)+entry.message.length>1900) await flush()
      batch.push(entry)
    }
    await flush()
    state.events[name]=[...seen]
    await save(state)
    console.log('Sent '+sent+' '+name+' event alerts')
  }
}

async function main(){
  const webhook=process.env.PICKS_DISCORD_WEBHOOK
  if(!webhook){
    if(process.env.PICKS_TEST_ALERT==='true'||process.env.PICKS_TEST_EVENTS==='true') throw Error('Set the PICKS_DISCORD_WEBHOOK repository secret first')
    console.log('Ultimate Picks alerts are disabled')
    return
  }
  if(!/^https:\/\/discord\.com\/api\/webhooks\/\d+\/[\w-]+$/.test(webhook)) throw Error('Discord webhook URL has an unexpected format')
  if(process.env.PICKS_TEST_EVENTS==='true'){
    const samples=[
      ['SEC Form 4 purchase','Sample insider purchase of US$125,000.','form4'],
      ['FDA drug approval','Sample drug approval for a publicly traded company.','fda'],
      ['First federal contract','Sample award with no earlier federal contract found.','contracts'],
      ['Congressional stock purchase','Sample disclosure with a US$100,000–US$250,000 purchase range.','feed']
    ]
    for(const [label,example,route] of samples){
      await send(webhook,'**TEST — '+label+'**\n'+example+'\n'+link(route))
      console.log('Discord accepted test alert: '+label)
    }
    return
  }
  if(process.env.PICKS_TEST_ALERT==='true'){
    await send(webhook,'✅ **Road to TFSA Millionaire** · Ultimate Picks phone alerts are connected.\n<'+LIVE+'#/picks>')
    console.log('Sent test notification')
    return
  }
  const files=['snapshot','contracts','canadian-contracts','fda','form4']
  const snapshots=await Promise.all(files.map(file=>read(DIRECTORY+'/'+file+'.json')))
  const state=await read(STATE)??{}
  await eventAlerts(webhook,state,snapshots)
  if(snapshots.some(snapshot=>!snapshot?.updated||snapshot.error||snapshot.status==='failed')){
    console.log('Skipped Ultimate Picks alerts because at least one snapshot is unavailable')
    return
  }
  const minScore=Number(process.env.PICKS_MIN_SCORE||0)
  if(!Number.isInteger(minScore)||minScore<0||minScore>100) throw Error('PICKS_MIN_SCORE must be a whole number from 0 to 100')
  const [congress,contracts,canada,fda,form4]=snapshots
  const today=new Date().toLocaleDateString('en-CA',{timeZone:'America/Toronto'})
  const picks=rankPicks(congress,{contracts,canada,fda,form4},today)
    .filter(pick=>pick.score>=minScore&&pick.coverage>=2)
  const previous=new Set(state.notified??[])
  const pending=picks.filter(pick=>!previous.has(pick.ticker)).slice(0,MAX_PER_RUN)
  if(pending.length){
    const entries=pending.map(pick=>{
      const evidence=pick.factors.filter(factor=>factor.points>0).map(factor=>factor.source+' '+factor.points).join(' · ')
      return '**'+pick.ticker+'** · '+pick.score+'/100 · '+evidence+'\n<'+LIVE+'#/picks/'+encodeURIComponent(pick.ticker)+'>'
    })
    await send(webhook,'**The Ultimate Picks — new qualifying signals**\n\n'+entries.join('\n\n'))
  }
  const confirmed=new Set([...previous,...pending.map(pick=>pick.ticker)])
  const notified=picks.filter(pick=>confirmed.has(pick.ticker)).map(pick=>pick.ticker)
  await save({...state,notified})
  console.log('Ultimate Picks alerts sent for '+pending.length+' qualifying tickers')
}

await main().catch(error=>{
  console.error(error.message)
  process.exitCode=1
})
