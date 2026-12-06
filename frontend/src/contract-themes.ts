const themes = [
  {name:'Military drones and autonomous systems',potential:'Very high',focus:'Drone procurement and counter-drone technology',terms:/\b(?:drones?|counter[- ]?uas|unmanned (?:aircraft|aerial|aerial systems?|systems?)|sUAS|UAVs?)\b/i},
  {name:'Biotechnology and pharmaceuticals',potential:'Very high',focus:'Vaccines, therapeutics and government stockpiling',terms:/\b(?:vaccines?|biotechnology|pharmaceuticals?|therapeutics?|biologics|antivirals?)\b/i},
  {name:'Space and satellite technology',potential:'Very high',focus:'Satellite manufacturing, launches and lunar missions',terms:/\b(?:satellites?|spacecraft|space vehicles?|lunar|orbital launch(?:es)?|space launch(?:es)?)\b/i},
  {name:'AI and military software',potential:'High',focus:'Intelligence analysis and autonomous systems',terms:/\b(?:artificial intelligence|machine learning|large language models?|intelligence analysis|autonomous systems|military software|defen[cs]e software)\b/i},
  {name:'Rare earths and critical minerals',potential:'High',focus:'Mining, processing and domestic supply chains',terms:/\b(?:rare earths?|critical minerals?|lithium (?:mining|processing)|mineral processing)\b/i},
  {name:'Nuclear energy',potential:'High',focus:'Reactor development and uranium procurement',terms:/\b(?:nuclear (?:energy|power|reactors?|fuel)|uranium|small modular reactors?)\b/i},
  {name:'Cybersecurity',potential:'High',focus:'Government network security',terms:/\b(?:cyber[- ]?security|network security|zero trust|cyber defen[cs]e|penetration test(?:ing|s)?)\b/i},
  {name:'Semiconductors',potential:'High',focus:'Domestic manufacturing and specialized chips',terms:/\b(?:semiconductors?|microelectronics|integrated circuits?|chip fabrication|wafer fabrication)\b/i},
  {name:'Medical equipment',potential:'Moderate–high',focus:'Diagnostics and emergency medical supplies',terms:/\b(?:diagnostic (?:equipment|devices?|reagents?|tests?)|medical (?:equipment|devices?|supplies)|surgical instruments?|ventilators?)\b/i},
  {name:'Traditional defence manufacturing',potential:'Moderate',focus:'Aircraft and military vehicles',terms:/\b(?:aircraft|military vehicles?|armored vehicles?|defen[cs]e manufacturing|naval vessels?|combat vehicles?)\b/i},
  {name:'Infrastructure and construction',potential:'Moderate',focus:'Bridges, roads and government buildings',terms:/\b(?:construction|bridges?|highways?|road (?:repair|work|resurfacing)|building renovation|civil engineering)\b/i},
]
export const contractThemes=themes.map(({terms,...theme},index)=>({...theme,rank:index+1,terms}))

export function awardThemes(description:string|null,industry:string|null){
  const text=[description,industry].filter(Boolean).join(' · ')
  return contractThemes.flatMap(theme=>{
    const evidence=text.match(theme.terms)?.[0]
    return evidence?[{...theme,evidence}]:[]
  })
}
