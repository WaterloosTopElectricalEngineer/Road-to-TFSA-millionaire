import {createHash} from 'node:crypto'
import {execFile} from 'node:child_process'
import {mkdtemp,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {promisify} from 'node:util'
import {eventAlerts,publishedFeed} from './send-pick-alerts.mjs'

const run=promisify(execFile)
const API='https://discord.com/api/v10'
const token=process.env.PORTFOLIO_DISCORD_BOT_TOKEN
const intake=process.env.PORTFOLIO_DISCORD_INTAKE_CHANNEL
const output=process.env.PORTFOLIO_DISCORD_ALERT_CHANNEL
const owner=process.env.PORTFOLIO_DISCORD_OWNER_ID
const idPattern=/^\d{17,20}$/
const tickerPattern=/^[A-Z][A-Z0-9]{0,6}(?:[.\-][A-Z0-9]{1,4}){0,2}$/

async function discord(path,body,method=body?'POST':'GET'){
  const response=await fetch(API+path,{
    method,redirect:'error',signal:AbortSignal.timeout(12000),
    headers:{Authorization:'Bot '+token,'Content-Type':'application/json'},
    body:body?JSON.stringify(body):undefined
  })
  if(!response.ok) throw Error('Discord API request failed ('+response.status+')')
  return response.json()
}

const post=(channel,body)=>discord('/channels/'+channel+'/messages',{...body,allowed_mentions:{parse:[]}})
const normalize=ticker=>ticker.replaceAll('-','.')
const digest=(section,id)=>createHash('sha256').update(section+'\0'+id).digest('hex')

function parseTickers(content){
  const symbols=content.trim().toUpperCase().split(/[ ,\s]+/)
  return symbols.length<=100&&symbols.every(symbol=>tickerPattern.test(symbol))
    ?new Set(symbols.map(normalize)):null
}

function suggestedTickers(proposal,bot){
  if(proposal?.author?.id!==bot||proposal.channel_id!==intake||!proposal.message_reference?.message_id) return null
  const list=/^Possible tickers: \*\*([^*]+)\*\*\./.exec(proposal.content??'')?.[1]
  return list?parseTickers(list):null
}

function confirmed(message,bot){
  const content=message.content?.trim().toUpperCase()??''
  if(content==='!TRACK NONE') return new Set()
  if(content.startsWith('!TRACK ')) return parseTickers(content.slice(7))

  const holdings=suggestedTickers(message.referenced_message,bot)
  if(!holdings||content==='YES') return holdings
  const removals=parseTickers(content)
  if(!removals||[...removals].some(ticker=>!holdings.has(ticker))) return null
  for(const ticker of removals) holdings.delete(ticker)
  return holdings
}

async function* history(channel){
  let before=''
  while(true){
    const messages=await discord('/channels/'+channel+'/messages?limit=100'+(before?'&before='+before:''))
    yield* messages
    if(messages.length<100) return
    before=messages.at(-1).id
  }
}

async function readScreenshot(attachments){
  const directory=await mkdtemp(join(tmpdir(),'portfolio-ocr-'))
  const symbols=new Set()
  try{
    for(const [index,attachment] of attachments.entries()){
      const url=new URL(attachment.url)
      if(url.protocol!=='https:'||!['cdn.discordapp.com','media.discordapp.net'].includes(url.hostname)) continue
      const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(12000)})
      if(!response.ok) throw Error('Screenshot download failed')
      const bytes=await response.arrayBuffer()
      if(bytes.byteLength>8_000_000) continue
      const file=join(directory,String(index))
      await writeFile(file,Buffer.from(bytes))
      const {stdout}=await run('tesseract',[file,'stdout','--psm','11'],{timeout:20000})
      for(const line of stdout.split('\n')){
        const first=line.trim().split(/\s+/)[0]
        if(tickerPattern.test(first)&&!['CAD','USD','TFSA','RRSP','FHSA','RESP','CASH','II','O','ES'].includes(first)) symbols.add(first)
      }
    }
  }finally{
    await rm(directory,{recursive:true,force:true})
  }
  return [...symbols].slice(0,100)
}

async function readHoldings(bot){
  let screenshot
  let holdings=null
  let confirmation
  let pendingYes
  let ownerMessage=false
  let repliedToScreenshot=false
  let attachmentsVisible=false
  const replied=new Set()
  const acknowledgments=new Map()
  for await(const message of history(intake)){
    if(message.author?.id===bot){
      const replyTo=message.message_reference?.message_id
      if(replyTo){
        replied.add(replyTo)
        if(message.content?.startsWith('Confirmed.')&&!acknowledgments.has(replyTo)) acknowledgments.set(replyTo,message)
      }
      if(pendingYes){
        holdings=suggestedTickers(message,bot)
        if(holdings){
          confirmation=pendingYes
          break
        }
      }
    }
    if(message.author?.id!==owner) continue
    ownerMessage=true
    attachmentsVisible ||= Boolean(message.attachments?.length)
    holdings=confirmed(message,bot)
    if(holdings){
      confirmation=message.id
      break
    }
    if(!message.message_reference&&/^yes[.!]?$/i.test(message.content?.trim()??'')) pendingYes??=message.id
    if(message.attachments?.length) pendingYes=undefined
    const images=message.attachments?.filter(file=>file.size<=8_000_000&&
      (/^image\/(png|jpeg|webp)$/.test(file.content_type??'')||
        (!file.content_type&&/\.(png|jpe?g|webp)$/i.test(file.filename??''))))
    repliedToScreenshot ||= Boolean(images?.length&&replied.has(message.id))
    if(!screenshot&&images?.length&&!replied.has(message.id)) screenshot={id:message.id,images:images.slice(0,4)}
  }
  if(confirmation){
    const content=holdings.size?'Confirmed. Tracking '+holdings.size+' ticker'+(holdings.size===1?'':'s')+'.\n'+[...holdings].join(', ')
      :'Confirmed. Your tracked list is empty.'
    const previous=acknowledgments.get(confirmation)
    if(!previous&&!replied.has(confirmation)){
      await post(intake,{content,message_reference:{message_id:confirmation,fail_if_not_exists:false}})
      console.log('Acknowledged the portfolio confirmation with its ticker list.')
    }else if(previous&&previous.content!==content){
      await discord('/channels/'+intake+'/messages/'+previous.id,{content,allowed_mentions:{parse:[]}},'PATCH')
      console.log('Updated the portfolio confirmation with its ticker list.')
    }
  }
  if(screenshot){
    const guesses=await readScreenshot(screenshot.images)
    const example=guesses.length?'Possible tickers: **'+guesses.join(', ')+'**.\n':'I couldn’t read any ticker symbols.\n'
    const instructions=guesses.length
      ?'Send `yes` to accept the latest suggestions, or reply directly with the tickers to remove (for example, `AAPL MSFT`).'
      :'Send `!track TICKER1 TICKER2` to enter your full list manually.'
    await post(intake,{content:example+instructions+' Use `!track` with the full list if you need to add missing tickers.',
      message_reference:{message_id:screenshot.id,fail_if_not_exists:false}})
    console.log('Posted screenshot review reply in the upload channel.')
  }else if(repliedToScreenshot){
    console.log('A screenshot already has a bot reply in the upload channel.')
  }else if(!holdings){
    console.log(!ownerMessage?'No messages from the configured owner in the upload channel.'
      :attachmentsVisible?'No supported screenshot attachment from the configured owner.'
      :'Owner messages found, but Discord returned no visible attachments.')
  }
  return holdings
}

async function requireServerChannels(){
  const channels=await Promise.allSettled([intake,output].map(channel=>discord('/channels/'+channel)))
  const failures=channels.flatMap((result,index)=>result.status==='rejected'
    ?[(index===0?'Upload channel':'Alerts channel')+': '+result.reason.message]:[])
  if(failures.length) throw Error(failures.join(' | '))
  const [upload,alerts]=channels.map(result=>result.value)
  if(!upload.guild_id||upload.guild_id!==alerts.guild_id||upload.type!==0||alerts.type!==0){
    throw Error('Use two text channels in the same Discord server')
  }
}

async function main(){
  if(!token||![intake,output,owner].every(value=>idPattern.test(value??''))||intake===output)
    throw Error('Configure the bot token, two distinct channel IDs, and Discord owner ID')
  await requireServerChannels()
  const bot=(await discord('/users/@me')).id
  const holdings=await readHoldings(bot)
  if(!holdings?.size) return
  const today=new Date().toLocaleDateString('en-CA',{timeZone:'America/Toronto'})
  const firstDate=new Date(Date.parse(today)-2*86400000).toISOString().slice(0,10)
  const seen=new Set()
  for await(const message of history(output)){
    const date=new Date(message.timestamp).toLocaleDateString('en-CA',{timeZone:'America/Toronto'})
    if(date<firstDate) break
    if(message.author?.id===bot){
      for(const card of message.embeds??[]) if(card.footer?.text) seen.add(card.footer.text)
    }
  }
  const files=['snapshot.json.gz','contracts.json','canadian-contracts.json','fda.json','form4.json']
  const snapshots=(await Promise.allSettled(files.map(publishedFeed))).map(result=>result.value)
  const matches=(section,row)=>section==='contracts'
    ?row.tickers.some(symbol=>holdings.has(normalize(symbol+(row.exchange==='TSX'?'.TO':row.exchange==='TSXV'?'.V':''))))
    :String(row.ticker??'').split(',').some(symbol=>holdings.has(normalize(symbol.trim())))
  let count=0
  await eventAlerts(null,{},snapshots,new Map(),date=>!!date&&date>=firstDate&&date<=today,true,{
    matches,persist:async()=>{},log:()=>{},
    deliver:async(entries,section)=>{
      const embeds=entries.flatMap(entry=>{
        const key=digest(section,entry.id)
        return seen.has(key)?[]:[{...entry.card,footer:{text:key}}]
      })
      if(embeds.length){
        for(let index=0;index<embeds.length;index+=2) await post(output,{embeds:embeds.slice(index,index+2)})
        count+=embeds.length
        for(const card of embeds) seen.add(card.footer.text)
      }
    }
  })
  console.log('Portfolio check completed. New matching alerts: '+count)
}

await main().catch(error=>{
  console.error(error.message)
  process.exitCode=1
})
