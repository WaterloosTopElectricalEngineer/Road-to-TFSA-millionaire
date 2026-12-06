import {useEffect,useState} from 'react'
import type {ReactNode} from 'react'
import {ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, ExternalLink, Activity} from 'lucide-react'
import {Bar, CartesianGrid, ComposedChart, Line, ReferenceDot, ResponsiveContainer, Tooltip, XAxis, YAxis} from 'recharts'
import {amount,currency,href,number,percent} from './model'
import type {Trade} from './model'

export function Panel({title,description,action,children,className=''}:{title:string;description?:string;action?:ReactNode;children:ReactNode;className?:string}) {
  return <section className={'panel '+className}><div className="panel-head"><div><h2>{title}</h2>{description&&<p>{description}</p>}</div>{action}</div>{children}</section>
}
export function Empty({children}:{children:ReactNode}) {return <div className="empty"><Activity size={22}/><p>{children}</p></div>}
export function Metric({label,value,detail,icon}:{label:string;value:ReactNode;detail?:ReactNode;icon?:ReactNode}) {
  return <div className="metric"><span>{label}{icon}</span><strong>{value}</strong>{detail&&<small>{detail}</small>}</div>
}
export function Change({value,unit}:{value:number|null|undefined;unit?:string}) {
  return <span className={value==null?'muted':value>0?'positive':value<0?'negative':''}>{percent(value,unit)}</span>
}
export type Column<T>={id:string;label:string;value:(row:T)=>number|string|null;render?:(row:T)=>ReactNode}
export function Table<T>({rows,columns,rowKey,defaultSort,defaultDescending=true,limit=12,empty='No results match these filters.'}:{rows:T[];columns:Column<T>[];rowKey:(row:T)=>string;defaultSort:string;defaultDescending?:boolean;limit?:number;empty?:string}) {
  const [sort,setSort]=useState({id:defaultSort,desc:defaultDescending})
  const [page,setPage]=useState(0)
  const column=columns.find(column=>column.id===sort.id)
  const ordered=column?[...rows].sort((a,b)=>{
    const one=column.value(a),two=column.value(b)
    if(one==null||one==='') return two==null||two===''?0:1
    if(two==null||two==='') return -1
    return (sort.desc?-1:1)*(typeof one==='number'&&typeof two==='number'?one-two:String(one).localeCompare(String(two)))
  }):rows
  const pages=Math.max(1,Math.ceil(ordered.length/limit))
  const current=Math.min(page,pages-1)
  if(!rows.length) return <Empty>{empty}</Empty>
  return <><div className="table-wrap" tabIndex={0} aria-label="Scrollable results"><table><thead><tr>{columns.map(col=><th key={col.id} aria-sort={sort.id===col.id?(sort.desc?'descending':'ascending'):'none'}><button onClick={()=>{setSort({id:col.id,desc:sort.id===col.id?!sort.desc:true});setPage(0)}}>{col.label}{sort.id===col.id?(sort.desc?<ArrowDown size={12}/>:<ArrowUp size={12}/>):<ArrowUpDown size={11}/>}</button></th>)}</tr></thead><tbody>{ordered.slice(current*limit,(current+1)*limit).map(row=><tr key={rowKey(row)}>{columns.map(col=><td key={col.id}>{col.render?col.render(row):typeof col.value(row)==='number'?number(col.value(row) as number,2):col.value(row)||'—'}</td>)}</tr>)}</tbody></table></div><div className="pagination"><span>{number(current*limit+1)}–{number(Math.min(ordered.length,(current+1)*limit))} of {number(ordered.length)}</span><div><button className="icon-button" aria-label="Previous page" disabled={!current} onClick={()=>setPage(current-1)}><ChevronLeft size={16}/></button><button className="icon-button" aria-label="Next page" disabled={current+1>=pages} onClick={()=>setPage(current+1)}><ChevronRight size={16}/></button></div></div></>
}
export function Filing({row}:{row:Trade}) {
  const house=/^https:\/\/disclosures-clerk\.house\.gov\/public_disc\/ptr-pdfs\/\d{4}\/\d+\.pdf$/.test(row.url)
  const senate=/^https:\/\/efdsearch\.senate\.gov\/search\/view\/(?:ptr|paper)\/[a-f0-9-]{36}\/$/.test(row.url)
  return house||senate?<a href={row.url} target="_blank" rel="noreferrer" aria-label={'Original filing '+row.filingId}>Filing <ExternalLink size={12}/></a>:<span>—</span>
}
export function Action({action}:{action:string}) {return <span className={'action '+(action==='Purchase'?'buy':action.toLowerCase().includes('sale')?'sell':'')}>{action}</span>}
export function tradeColumns(full=true):Column<Trade>[] {
  const compact:Column<Trade>[]=[
    {id:'stock',label:'Asset',value:r=>r.ticker??r.company,render:r=><div className="table-primary">{r.ticker?<a href={href('stocks',r.ticker)}>{r.ticker}</a>:<strong>{r.asset??'Other'}</strong>}<small title={r.company}>{r.company}</small></div>},
    {id:'member',label:'Member',value:r=>r.name,render:r=><div className="table-primary"><a href={href('members',r.member)}>{r.name}</a><small>{r.chamber} · {r.state}</small></div>},
    {id:'action',label:'Action',value:r=>r.action,render:r=><Action action={r.action}/>},
    {id:'amount',label:'Amount',value:r=>r.midpoint??r.low,render:amount},
    {id:'trade',label:'Executed',value:r=>r.trade},
    {id:'filed',label:'Filed',value:r=>r.filed},
    {id:'delay',label:'Delay',value:r=>r.delay,render:r=><span className="delay">{r.delay}d</span>}
  ]
  return full?[...compact,
    {id:'publication',label:'Published',value:r=>r.publication},
    {id:'discovered',label:'Discovered (UTC)',value:r=>r.discovered,render:r=><>{r.discovered.slice(0,16).replace('T',' ')}{r.amendment==='replacement'&&<small className="tag">Amended</small>}</>},
    {id:'execution',label:'Since execution',value:r=>r.executionReturn,render:r=><Change value={r.executionReturn}/>},
    {id:'post',label:'Post-disclosure',value:r=>r.post,render:r=><Change value={r.post}/>},
    {id:'excess',label:'Post excess',value:r=>r.excess,render:r=><Change value={r.excess} unit=" pp"/>},
    {id:'price',label:'Last price',value:r=>r.latestPrice,render:r=>currency(r.latestPrice,2)},
    {id:'owner',label:'Owner',value:r=>r.owner},
    {id:'source',label:'Source',value:r=>r.filed,render:r=><Filing row={r}/>},
    {id:'details',label:'Details',value:r=>r.id,render:r=><a href={href('trade',r.id)}>Inspect</a>}
  ]:compact
}
export type ChartSeries={key:string;color:string;kind?:'line'|'bar'}
export function Chart({data,series,x='date',format=number,markers=[]}:{data:Record<string,string|number|null>[];series:ChartSeries[];x?:string;format?:(value:number)=>string;markers?:{x:string;y:number;buy:boolean}[]}) {
  if(!data.length) return <Empty>There are no observations for this view.</Empty>
  return <div className="chart"><div className="legend">{series.map(item=><span key={item.key}><i style={{background:item.color}}/>{item.key}</span>)}</div>
    <ResponsiveContainer width="100%" height={235}><ComposedChart data={data} margin={{top:10,right:12,left:0,bottom:2}} barGap={4}>
      <CartesianGrid vertical={false} stroke="#233047" strokeDasharray="3 4"/>
      <XAxis dataKey={x} tick={{fill:'#91a0b8',fontSize:11}} axisLine={false} tickLine={false} minTickGap={22}/>
      <YAxis tickFormatter={format} tick={{fill:'#91a0b8',fontSize:11}} axisLine={false} tickLine={false} width={58}/>
      <Tooltip formatter={value=>typeof value==='number'?format(value):value} contentStyle={{background:'#172235',border:'1px solid #30415e',borderRadius:8}} labelStyle={{color:'#e7edf7'}}/>
      {series.map(item=>item.kind==='line'?<Line key={item.key} type="linear" dataKey={item.key} stroke={item.color} strokeWidth={2} dot={data.length===1} isAnimationActive={false}/>:<Bar key={item.key} dataKey={item.key} fill={item.color} radius={[3,3,0,0]} maxBarSize={28} isAnimationActive={false}/>)}
      {markers.map((point,i)=><ReferenceDot key={i} x={point.x} y={point.y} r={4} stroke="#111827" fill={point.buy?'#44d7aa':'#ff8d8a'}/>)}
    </ComposedChart></ResponsiveContainer></div>
}
export function useStored<T>(key:string,initial:T) {
  const [value,setValue]=useState<T>(()=>{try{return JSON.parse(localStorage.getItem(key)??'null')??initial}catch{return initial}})
  useEffect(()=>{try{localStorage.setItem(key,JSON.stringify(value))}catch{/* browser storage may be unavailable */}},[key,value])
  return [value,setValue] as const
}
