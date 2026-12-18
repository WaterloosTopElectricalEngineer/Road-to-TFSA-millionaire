import {expect,test} from '@playwright/test'
import {simulate} from '../src/backtest'
import type {Strategy} from '../src/backtest'
import type {Snapshot,Trade} from '../src/model'

const testTrade:Trade = {
  id:'fixture-only',filingId:'1234567',member:'T000001',name:'Test Member',state:'CA',party:'Independent',current:true,chamber:'House',
  ticker:'TST',company:'Test Equity',asset:'ST',action:'Purchase',trade:'2026-01-09',filed:'2026-01-12',
  publication:null,discovered:'2026-01-12T22:00:00Z',retrieved:'2026-01-12T22:00:00Z',available:'2026-01-12',entry:'2026-01-13',
  low:1001,high:15000,midpoint:8000.5,owner:'Self',url:'https://disclosures-clerk.house.gov/public_disc/ptr-pdfs/2026/1234567.pdf',
  source:'Fixture',amendment:'new',delay:3,publicDelay:null,latestPrice:120,priceDate:'2026-01-15',entryPrice:100,
  executionPrice:90,executionReturn:33.3,executionExcess:27,post:20,excess:15,horizons:{}
}
const snapshot:Snapshot={status:'ok',updated:'2026-01-15T22:00:00Z',pricing:'Fixture',pricingDate:'2026-01-15',mode:'observed',
  coverage:['2026-01-09','2026-01-15'],trades:[testTrade],prices:{
    SPY:{'2026-01-12':[100,100],'2026-01-13':[100,100],'2026-01-14':[102,103],'2026-01-15':[104,105]},
    TST:{'2026-01-13':[100,100],'2026-01-14':[110,110],'2026-01-15':[120,120]}
  }}
const defaults:Strategy={capital:1000,size:700,sizing:'cash',delay:7,hold:1,maxPositions:1,maxWeight:100,
  cost:5,slippage:0,start:'2026-01-12',end:'2026-01-15',members:'',tickers:'',exits:false,minFrequency:'',minExcess:'',benchmark:'SPY'}

test('limits capital and positions and applies commissions',()=>{
  const result=simulate({...snapshot,trades:[testTrade,{...testTrade,id:'fixture-second'}]},defaults)
  expect(result.completed).toHaveLength(1)
  expect(result.skipped).toBe(1)
  expect(result.fees).toBe(10)
  expect(result.end).toBeCloseTo(1059.5)
  expect(result.benchmarkReturn).toBeCloseTo(5)
  const constrained=simulate(snapshot,{...defaults,capital:9})
  expect(constrained.completed).toHaveLength(0)
  expect(constrained.end).toBe(9)
})

test('excludes same-session and future performance from eligibility',()=>{
  const history=Array.from({length:25},(_,i)=>({...testTrade,id:'prior-'+i,entry:'2025-12-01',available:'2025-11-30',
    horizons:{'21':{date:i<18?'2026-01-12':'2026-01-13',value:30,excess:30}}}))
  const options={...defaults,minExcess:'1'}
  expect(simulate({...snapshot,trades:[testTrade,...history]},options).completed).toHaveLength(0)
  expect(simulate({...snapshot,trades:[testTrade,...history.map(row=>({...row,horizons:{'21':{date:'2026-01-12',value:30,excess:30}}}))]},options).completed).toHaveLength(1)
  expect(()=>simulate({...snapshot,mode:'filing'},defaults)).toThrow(/observed availability/)
})

test.beforeEach(async({page})=>{
  await page.route('**/data/canadian-contracts.json',route=>route.fulfill({json:{awards:[]}}))
  await page.route('**/data/snapshot.json',route=>route.fulfill({json:snapshot}))
})

test('navigation, charts, table sorting, filters, and persistent watchlist',async({page})=>{
  await page.goto('/')
  await expect(page.getByRole('heading',{name:'Market Overview'})).toBeVisible()
  await expect(page.locator('.recharts-surface').first()).toBeVisible()
  await page.getByRole('link',{name:'Congressional Traders'}).click()
  await expect(page.getByText('No members match')).toBeVisible()
  await page.getByRole('button',{name:'Show all traders'}).click()
  await expect(page.getByRole('link',{name:'Test Member'})).toBeVisible()
  await page.getByRole('button',{name:'Median delay'}).click()
  await expect(page.getByRole('columnheader',{name:'Median delay'})).toHaveAttribute('aria-sort','descending')
  await page.getByRole('button',{name:'Filters'}).click()
  await page.getByLabel('Saved screen name').fill('My screen')
  await page.getByRole('button',{name:'Save screen'}).click()
  await page.getByRole('link',{name:'Test Member'}).click()
  await page.getByRole('button',{name:'Watch',exact:true}).click()
  await page.getByRole('link',{name:'Watchlist'}).click()
  await expect(page.getByRole('link',{name:'Test Member'})).toBeVisible()
  await expect(page.getByRole('link',{name:'My screen'})).toBeVisible()
  await page.reload()
  await expect(page.getByRole('link',{name:'Test Member'})).toBeVisible()
  await page.getByRole('link',{name:'Recent Trades'}).click()
  await page.getByRole('combobox',{name:'Action',exact:true}).selectOption('Sales')
  await expect(page.getByText('No results match')).toBeVisible()
  await page.getByRole('combobox',{name:'Action',exact:true}).selectOption('Purchases')
  await expect(page.getByRole('link',{name:'Inspect'})).toBeVisible()
  await page.getByRole('link',{name:'Inspect'}).click()
  await expect(page.getByRole('heading',{name:'Transaction details'})).toBeVisible()
})

test('mobile search and navigation',async({page})=>{
  await page.setViewportSize({width:390,height:844})
  await page.goto('/')
  await expect(page.getByRole('heading',{name:'Market Overview'})).toBeVisible()
  await page.getByRole('button',{name:'Open navigation'}).click()
  await page.getByRole('link',{name:'Stock Intelligence'}).click()
  await expect(page.getByRole('heading',{name:'Stock Intelligence',exact:true})).toBeVisible()
  const search=page.getByRole('combobox',{name:'Global search'})
  await search.fill('TST')
  await search.press('ArrowDown')
  await search.press('Enter')
  await expect(page.getByRole('heading',{name:'TST',exact:true})).toBeVisible()
  const horizontal=await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth)
  expect(horizontal).toBe(false)
})

test('dashboard separates buys and sales and shows the same member activity in both filing tables',async({page})=>{
  await page.clock.setFixedTime(new Date('2026-01-20T18:00:00Z'))
  const buy={...testTrade,dashboardGains:{'42':5,'231':20},horizons:{'21':{date:'2025-12-19',value:10,excess:9},'42':{date:'2026-01-19',value:5,excess:4},'252':{date:'2026-01-19',value:20,excess:19}}}
  await page.route('**/data/snapshot.json',route=>route.fulfill({json:{...snapshot,dashboardPricing:{source:'MarketParquet',checked:'2026-01-20',start:'2025-01-21',end:'2026-01-19'},trades:[
    buy,{...testTrade,id:'sale',ticker:'SELL',action:'Partial Sale',midpoint:9000},
    {...testTrade,id:'old',ticker:'OLD',trade:'2025-10-01'}
  ]}}))
  await page.goto('/')
  const panel=(name:string)=>page.locator('section').filter({has:page.getByRole('heading',{name,exact:true})})
  await expect(panel('Most purchased stocks').getByText('TST',{exact:true})).toBeVisible()
  await expect(panel('Most purchased stocks').getByText('OLD',{exact:true})).toHaveCount(0)
  await expect(panel('Most sold stocks').getByText('$9,000',{exact:true})).toBeVisible()
  for(const title of ['Recent purchase filings','Recent sale filings','Most active members']){
    await expect(panel(title).getByRole('button',{name:'2-month gain'})).toBeVisible()
    await expect(panel(title).getByText('+5%',{exact:true}).first()).toBeVisible()
    await expect(panel(title).getByText('+20%',{exact:true}).first()).toBeVisible()
    await expect(panel(title).getByText('11 months').first()).toBeVisible()
    await expect(panel(title).getByRole('cell',{name:'2',exact:true}).first()).toBeVisible()
  }
})

test('member history shows cumulative net gains and Toronto update times',async({page})=>{
  const buy={...testTrade,midpoint:1000,dashboardGainDates:{'21':'2026-02-13','42':'2026-03-16'},dashboardGains:{'21':10,'42':-5}}
  await page.route('**/data/snapshot.json',route=>route.fulfill({json:{...snapshot,updated:'2026-01-15T22:00:00Z',trades:[buy]}}))
  await page.goto('/#/members/'+buy.member)
  const panel=page.locator('section').filter({has:page.getByRole('heading',{name:'Estimated net gain over time'})})
  await expect(panel.getByText('-$50.00',{exact:true})).toBeVisible()
  await expect(panel.getByText('2026-02-13 to 2026-03-16')).toBeVisible()
  await page.getByRole('link',{name:'Settings',exact:true}).click()
  await expect(page.locator('dd').filter({hasText:/5:00.*(?:EST|GMT-5)/i}).first()).toBeVisible()
})

test('government contracts filters combine date, option, size, industry, and obligations',async({page})=>{
  const award={id:'CONT_TEST',award:'TEST',company:'Sample Corporation',date:'2026-01-16',amount:250000,options:'Listed on Cboe',tickers:['TEST'],optionTickers:['TEST'],match:'Recipient',size:'Small business',industry:'Engineering',businessCategories:['Small Business'],contractType:'DEFINITIVE CONTRACT',agency:'Sample agency'}
  await page.route('**/data/contracts.json',route=>route.fulfill({json:{updated:'2026-01-17T01:00:00Z',stockSource:true,optionVenues:4,awards:[award,{...award,id:'CONT_OTHER',company:'Other Company',amount:100000,options:'Unknown'},{...award,id:'CONT_UNMATCHED',company:'Unmatched Company',tickers:[],optionTickers:[],options:'Unknown'}]}}))
  await page.goto('/#/contracts')
  await expect(page.getByText('Sample Corporation')).toBeVisible()
  await expect(page.getByText('Unmatched Company')).toHaveCount(0)
  await page.getByRole('combobox',{name:'Stock and options'}).selectOption('Listed on Cboe')
  await page.getByRole('combobox',{name:'Business size'}).selectOption('Small business')
  await page.getByRole('combobox',{name:'NAICS industry'}).selectOption('Engineering')
  await page.getByLabel('Award date from').fill('2026-01-15')
  await page.getByLabel('Minimum reported amount').fill('200000')
  await expect(page.getByText('1 of 2 awards with public ticker matches shown')).toBeVisible()
  await expect(page.getByRole('link',{name:'TEST',exact:true})).toHaveAttribute('href','https://www.usaspending.gov/award/CONT_TEST')
  await page.getByLabel('Maximum reported amount').fill('249999')
  await expect(page.getByText('No awards match the selected filters.')).toBeVisible()
})


test('contract activity scores sort awards and explain company profiles',async({page})=>{
  const basic={parent:null,date:'2026-01-16',options:'Unknown',tickers:['TEST'],optionTickers:[],match:'Reported parent',size:'Small business',industry:'Engineering',businessCategories:['Small Business'],contractType:'DEFINITIVE CONTRACT',agency:'Sample agency'}
  await page.route('**/data/contracts.json',route=>route.fulfill({json:{awards:[
    {...basic,id:'B',award:'B',company:'Bridge partner',amount:250000,description:'Bridge construction'},
    {...basic,id:'A1',award:'A1',company:'Flight partner',amount:200000,description:'Unmanned aircraft procurement'},
    {...basic,id:'A2',award:'A2',company:'Flight partner',amount:100000,description:'Drone procurement'}
  ]}}))
  await page.goto('/#/contracts')
  await expect(page.getByRole('row').nth(1)).toContainText('Flight partner')
  await page.getByRole('combobox',{name:'Industry theme'}).selectOption('Military drones and autonomous systems')
  await expect(page.getByText('2 of 3 awards with public ticker matches shown')).toBeVisible()
  await page.getByRole('link',{name:'Flight partner',exact:true}).first().click()
  await expect(page.getByRole('heading',{name:'Flight partner',exact:true})).toBeVisible()
  await expect(page.getByText('$300,000.00',{exact:true})).toBeVisible()
  await expect(page.getByRole('heading',{name:'Contract potential score'})).toBeVisible()
  await expect(page.getByText(/2 matching awards · Matched text/)).toBeVisible()
  await expect(page.getByRole('link',{name:'A1',exact:true})).toHaveAttribute('href','https://www.usaspending.gov/award/A1')
})

test('FDA and Form 4 report dates and open source-linked event details',async({page})=>{
  const common={company:'Test Listed Corp',ticker:'TST',date:'2026-01-12'}
  await page.route('**/data/fda.json',route=>route.fulfill({json:{items:[{...common,id:'approval',title:'Sample Product',kind:'Original approval',indication:'Sample label text',url:'https://www.accessdata.fda.gov/scripts/cder/daf/test'}]}}))
  await page.route('**/data/form4.json',route=>route.fulfill({json:{items:[{...common,id:'purchase',title:'Common Stock',filed:'2026-01-13',owners:[{name:'Sample Buyer',role:'Director'}],shares:10,amount:500,ownershipEstimate:{after:2,before:1.9,change:0.1,sharesOutstanding:10000,asof:'2026-01-05',accession:'0000000001-26-000001'},notes:['Example footnote'],url:'https://www.sec.gov/Archives/edgar/data/123/test.txt'}]}}))
  await page.route('**/data/snapshot.json',route=>route.fulfill({json:{...snapshot,fdaReturns:{
    approval:[{ticker:'TST',value:12.5,start:'2026-01-12',end:'2026-01-15'}]
  },form4Returns:{
    purchase:[{ticker:'TST',value:8.5,start:'2026-01-12',end:'2026-01-15'}]
  }}}))
  await page.goto('/#/fda')
  await expect(page.getByRole('columnheader',{name:'Approval date'})).toBeVisible()
  await expect(page.getByText('+12.5%',{exact:true})).toBeVisible()
  await page.getByRole('link',{name:'Sample Product'}).click()
  await expect(page.getByText('Sample label text')).toBeVisible()
  await page.getByRole('link',{name:'SEC Form 4',exact:true}).click()
  await expect(page.getByText('Sample Buyer')).toBeVisible()
  await expect(page.getByText('2%',{exact:true})).toBeVisible()
  await expect(page.getByText('+0.1 pp',{exact:true})).toBeVisible()
  await expect(page.getByText('Director',{exact:true})).toBeVisible()
  await expect(page.getByRole('columnheader',{name:'Stock change since purchase'})).toBeVisible()
  await expect(page.getByText('+8.5%',{exact:true})).toBeVisible()
  const headers=await page.getByRole('columnheader').allTextContents()
  expect(headers.slice(-3)).toEqual(['Company','Security','Buyer or reporting owner'])
  await page.getByRole('link',{name:'Common Stock'}).click()
  await expect(page.getByText('2026-01-12 to 2026-01-15')).toBeVisible()
  await expect(page.getByText('Example footnote')).toBeVisible()
  await expect(page.getByRole('link',{name:'SEC filing'})).toBeVisible()
})

test('Canadian contracts filter and open a CAD company profile',async({page})=>{
  const base={id:'US-1',award:'US award',company:'Test Vendor',date:'2026-01-16',amount:100000,options:'Unknown',tickers:['TST'],optionTickers:[],match:'Recipient',size:'Unknown',businessCategories:[],agency:'U.S. agency',description:'Network security'}
  const source='https://search.open.canada.ca/contracts/record/department%2Caward'
  await page.route('**/data/contracts.json',route=>route.fulfill({json:{awards:[base]}}))
  await page.route('**/data/canadian-contracts.json',route=>route.fulfill({json:{awards:[{
    ...base,id:'CA:award',award:'CA award',country:'Canada',currency:'CAD',url:source,agency:'Canadian agency',
    options:'Listed on Montréal Exchange',optionTickers:['TST']
  }]}}))
  await page.goto('/#/contracts')
  await expect(page.getByText('2 of 2 awards with public ticker matches shown')).toBeVisible()
  await page.getByRole('combobox',{name:'Government',exact:true}).selectOption('Canada')
  await expect(page.getByText('1 of 2 awards with public ticker matches shown')).toBeVisible()
  await expect(page.getByRole('link',{name:'CA award'})).toHaveAttribute('href',source)
  await page.getByRole('link',{name:'Test Vendor',exact:true}).click()
  await expect(page.getByText('Canadian federal contract analysis.')).toBeVisible()
  await expect(page.getByText('$100,000.00 CAD',{exact:true}).first()).toBeVisible()
  await expect(page.getByRole('link',{name:'US award'})).toHaveCount(0)
})

test('Ultimate Picks ranks corroborated tickers and links to each source',async({page})=>{
  await page.clock.setFixedTime(new Date('2026-01-20T18:00:00Z'))
  const contract={id:'award',award:'award',company:'Test Equity',date:'2026-01-15',amount:10000,tickers:['TST']}
  const approval={id:'approval',application:'NDA123',company:'Test Equity',ticker:'TST',date:'2026-01-13',title:'Sample product'}
  const buy={id:'purchase',accession:'0000000000-00-000000',company:'Test Equity',ticker:'TST',date:'2026-01-14',filed:'2026-01-15',owners:[{name:'Test Buyer',role:'Director'}]}
  await page.route('**/data/contracts.json',route=>route.fulfill({json:{awards:[contract]}}))
  await page.route('**/data/fda.json',route=>route.fulfill({json:{items:[approval,{...approval,id:'other',ticker:'FDAONLY'}]}}))
  await page.route('**/data/form4.json',route=>route.fulfill({json:{items:[buy,buy]}}))
  await page.goto('/#/picks')
  const ticker=page.getByRole('link',{name:'TST',exact:true})
  await expect(ticker).toBeVisible()
  await expect(page.getByText('FDAONLY',{exact:true})).toHaveCount(0)
  await ticker.click()
  await expect(page.getByRole('heading',{name:'Score breakdown'})).toBeVisible()
  await expect(page.getByRole('row').filter({hasText:'Form 4 purchases'}).filter({hasText:'/ 40'}).getByRole('cell',{name:'1',exact:true})).toBeVisible()
  await expect(page.getByRole('link',{name:'Sample product'})).toHaveAttribute('href','#/fda/approval')
})
