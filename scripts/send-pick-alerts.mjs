import {mkdir,readFile,rename,writeFile} from 'node:fs/promises'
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

async function main(){
  const webhook=process.env.PICKS_DISCORD_WEBHOOK
  if(!webhook){
    if(process.env.PICKS_TEST_ALERT==='true') throw Error('Set the PICKS_DISCORD_WEBHOOK repository secret first')
    console.log('Ultimate Picks alerts are disabled')
    return
  }
  if(!/^https:\/\/discord\.com\/api\/webhooks\/\d+\/[\w-]+$/.test(webhook)) throw Error('Discord webhook URL has an unexpected format')
  if(process.env.PICKS_TEST_ALERT==='true'){
    await send(webhook,'✅ **Road to TFSA Millionaire** · Ultimate Picks phone alerts are connected.\n<'+LIVE+'#/picks>')
    console.log('Sent test notification')
    return
  }
  const files=['snapshot','contracts','canadian-contracts','fda','form4']
  const snapshots=await Promise.all(files.map(file=>read(DIRECTORY+'/'+file+'.json')))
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
  const previous=new Set((await read(STATE))?.notified??[])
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
  await mkdir('data/cache',{recursive:true})
  await writeFile(STATE+'.tmp',JSON.stringify({notified}))
  await rename(STATE+'.tmp',STATE)
  console.log('Ultimate Picks alerts sent for '+pending.length+' qualifying tickers')
}

await main().catch(error=>{
  console.error(error.message)
  process.exitCode=1
})
