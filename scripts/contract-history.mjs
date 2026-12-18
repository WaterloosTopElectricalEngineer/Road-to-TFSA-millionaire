const US = 'https://api.usaspending.gov/api/v2/search/spending_by_award/'
const CA = 'https://open.canada.ca/data/api/action/datastore_search'
const RESOURCE = 'fac950c0-00d5-4ec1-a4d3-9cbebf98a305'

export function companyName(name){
  return name.normalize('NFKD').replace(/\p{M}/gu,'').replace(/[^\p{L}\p{N} ]/gu,' ').trim()
    .replace(/\s+/g,' ').replace(/ (incorporated|inc|corporation|corp|limited|ltd|llc|plc)$/i,'')
}

async function json(url,options){
  const response=await fetch(url,{...options,signal:AbortSignal.timeout(12000)})
  if(!response.ok) throw Error('Award history lookup failed ('+response.status+')')
  return response.json()
}

export async function hasPriorAward(name,date){
  const previousDay=new Date(Date.parse(date)-86400000).toISOString().slice(0,10)
  const us=await json(US,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
    filters:{award_type_codes:['A','B','C','D'],recipient_search_text:[name],
      time_period:[{start_date:'2007-10-01',end_date:previousDay,date_type:'new_awards_only'}]},
    fields:['Recipient Name','Base Obligation Date'],sort:'Base Obligation Date',order:'asc',limit:1,page:1
  })})
  if(!Array.isArray(us.results)) throw Error('Unexpected USAspending response')
  if(us.results.length) return true

  const query=new URLSearchParams({resource_id:RESOURCE,q:JSON.stringify({vendor_name:name}),
    fields:'contract_date',sort:'contract_date asc',limit:'100',include_total:'true'})
  const canada=await json(CA+'?'+query)
  const records=canada.result?.records
  if(!canada.success||!Array.isArray(records)) throw Error('Unexpected Canadian contract history response')
  if(records.some(record=>/^\d{4}-\d{2}-\d{2}$/.test(record.contract_date)&&record.contract_date<date)) return true
  if(records.some(record=>!/^\d{4}-\d{2}-\d{2}$/.test(record.contract_date))||records.length===100)
    throw Error('Canadian contract history is inconclusive')
  return false
}
