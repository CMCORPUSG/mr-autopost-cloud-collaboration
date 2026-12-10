// Local file organization. Logical aliases only; original files are never modified.
const leaf=p=>String(p??'').normalize('NFC').split(/[\\/]/).pop();
const stem=p=>leaf(p).replace(/\.[^.]+$/,'');
const ext=p=>leaf(p).match(/\.[^.]+$/)?.[0].toLowerCase()??'';
const norm=p=>String(p).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');
export const contentNumber=p=>{const ns=stem(p).match(/\d+/g);return ns?.length===1?Number(ns[0]):null;};
export function contentOrder(a,b){const x=contentNumber(a),y=contentNumber(b);return x!==null&&y!==null&&x!==y?x-y:String(a).localeCompare(String(b),'es',{numeric:true});}
export const fileKind=p=>/\.(jpg|jpeg|png)$/i.test(p)?'image':/\.mp4$/i.test(p)?'video':/\.srt$/i.test(p)?'srt':/\.(txt|md)$/i.test(p)?'text':'other';
function lang(p){const s=stem(p),m=s.match(/(?:[ ._-]+)(es|en|vi|vie|viet|vietnamese|vietnamita|tiengviet|esp|spa|eng|español|espanol|spanish|english|ingles|inglés)$/i);return m?{language:/^(vi|vie|viet|vietnamese|vietnamita|tiengviet)$/i.test(m[1])?'vi':/^(en|eng|english|ingles|inglés)$/i.test(m[1])?'en':'es',base:s.slice(0,m.index)}:{language:null,base:s};}
export const MAX_SLIDES=500;
export const slidePositionValid=n=>Number.isInteger(n)&&n>=1&&n<=MAX_SLIDES;
export function organizeContent(entries){
  const records=entries.map((e,index)=>({...e,index,original:leaf(e.path),kind:fileKind(e.path),slot:'none',logical:null,reason:'Sin asignar'}));
  const projected=[],occupied=new Map(),videos=[],duplicates=[],seen=new Set();
  for(const r of records){const k=(r.role??'mixed')+'|'+r.original.toLowerCase();if(seen.has(k))duplicates.push(r.original);seen.add(k);}
  let carousel=null;
  for(const r of records.filter(x=>x.kind==='video')){
    const wants=r.assignment==='carousel-video'||(r.assignment!=='video'&&(r.role==='carousel-video'||/carrusel|carousel/i.test(r.original)));
    if(wants&&carousel){r.reason='Ya hay un video de carrusel';continue;}
    r.slot=wants?'carousel-video':'video';
    r.logical=wants&&!/carrusel|carousel/i.test(r.original)?'carrusel-'+r.original:r.original;
    if(!wants&&/carrusel|carousel/i.test(r.logical))r.logical='video-'+r.index+'.mp4';
    if(!wants&&/^\d{3}$/.test(stem(r.logical)))r.logical='video-'+r.original;
    if(wants)carousel=r;
    r.reason='Video identificado';videos.push(r);projected.push({...r,path:r.logical});
  }
  videos.sort((a,b)=>contentOrder(a.original,b.original));
  function put(r,slot,reason){
    if(!slot||slot==='none'||occupied.has(slot))return false;
    const at=slot.indexOf(':'),type=slot.slice(0,at),target=slot.slice(at+1);
    const v=videos.find(x=>String(x.index)===target);
    if(type==='slide'&&r.kind==='image'&&/^\d+$/.test(target)&&slidePositionValid(Number(target)))r.logical=String(target).padStart(3,'0')+ext(r.original);
    else if(type==='cover'&&v&&r.kind==='image')r.logical=stem(v.logical)+ext(r.original);
    else if(['es','en','vi'].includes(type)&&v&&r.kind==='srt')r.logical=stem(v.logical)+'.'+type+'.srt';
    else if(type==='script'&&r.kind==='text'&&(v||target==='slides')){r.slot=slot;r.reason=reason;occupied.set(slot,r);return true;}
    else return false;
    r.slot=slot;r.reason=reason;occupied.set(slot,r);projected.push({...r,path:r.logical});return true;
  }
  const assets=records.filter(r=>['image','srt','text'].includes(r.kind));
  for(const r of assets)if(r.assignment)put(r,r.assignment,'Asignación manual');
  function findVideo(base,includeCarousel=true){
    const exact=videos.filter(v=>(includeCarousel||v.slot==='video')&&norm(stem(v.original))===norm(base));
    // A music-only carousel with the same number must not steal a narrated Reel's text.
    if(exact.length===1)return exact[0];
    const n=contentNumber(base+'.mp4');if(n===null)return null;
    const matches=videos.filter(v=>(includeCarousel||v.slot==='video')&&contentNumber(v.original)===n);
    return matches.length===1?matches[0]:null;
  }
  for(const r of assets){
    if(r.assignment||r.slot!=='none')continue;
    const folder=String(r.path).replace(/\\/g,'/').split('/').slice(0,-1).join('/');
    if(r.kind==='image'){
      const cover=r.role==='cover'||r.role==='carousel-cover'||/portada|cover|thumbnail|miniatura/i.test(r.original+' '+folder);
      const slide=r.role==='slide'||(!cover&&(/^\d{3}$/.test(stem(r.original))||/carrusel|carousel|slides|laminas|láminas/i.test(folder)));
      if(r.role==='carousel-cover'){if(carousel)put(r,'cover:'+carousel.index,'Portada del carrusel');continue;}
      if(slide){const n=contentNumber(r.original);if(n!==null)put(r,'slide:'+n,'Orden por número');continue;}
      const v=findVideo(stem(r.original).replace(/portada|cover|thumbnail|miniatura/ig,''),r.role!=='cover');if(v)put(r,'cover:'+v.index,'Coincidencia por nombre o número');
    }else if(r.kind==='srt'){
      const l=lang(r.original),v=/carrusel|carousel/i.test(r.original)&&carousel?carousel:findVideo(l.base,false);if(v&&l.language)put(r,l.language+':'+v.index,'Coincidencia por nombre o número');
    }else{
      if(/carrusel|carousel/i.test(r.original)){if(!put(r,'script:slides','Guion del carrusel')&&carousel)put(r,'script:'+carousel.index,'Guion del video del carrusel');continue;}
      const v=findVideo(stem(r.original).replace(/guion|guión|script/ig,''),false);if(v)put(r,'script:'+v.index,'Guion por nombre o número');
    }
  }
  // For explicitly selected carousel photos without a number, suggest the next free slot.
  for(const r of assets.filter(x=>x.role==='slide'&&!x.assignment&&x.slot==='none')){
    const n=Array.from({length:MAX_SLIDES},(_,i)=>i+1).find(i=>!occupied.has('slide:'+i));if(n)put(r,'slide:'+n,'Orden de selección; revisar');
  }
  for(const r of records.filter(x=>x.kind==='other'||(x.kind==='text'&&x.slot==='none'&&!x.assignment))){
    r.slot='other';r.logical=r.original;r.reason='Documento / otro';projected.push({...r,path:r.logical});
  }
  return {records,projected,videos,carousel,duplicates};
}
export function changeContentSlot(entries,organized,index,slot){
  const r=organized.records[index];if(!r||r.slot===slot)return entries;
  const next=entries.map(e=>({...e}));
  if(r.kind==='video'){
    if(!['video','carousel-video'].includes(slot))return entries;
    if(slot==='carousel-video'){const prev=organized.carousel;if(prev)next[prev.index].assignment='video';}
  }else{
    const valid=r.kind==='image'?/^(none|cover:\d+|slide:(?:[1-9]|[1-9]\d|[1-4]\d{2}|500))$/:r.kind==='srt'?/^(none|es:\d+|en:\d+|vi:\d+)$/:r.kind==='text'?/^(none|script:(?:\d+|slides))$/:null;
    if(!valid?.test(slot))return entries;
    const previous=slot==='none'?null:organized.records.find(x=>x.slot===slot);
    if(previous)next[previous.index].assignment=valid.test(r.slot)&&r.slot!=='none'?r.slot:'none';
  }
  next[index].assignment=slot;return next;
}
// Direct assignment of a text file to one narrated video. Existing selected files can be swapped.
export function assignTextFile(entries,o,file,slot){
  const match=/^(es|en|vi|script):(\d+)$/.exec(slot),v=match&&o.videos.find(x=>x.index===Number(match[2]));
  if(!v||!file?.name||fileKind(file.name)!==(match[1]==='script'?'text':'srt'))return entries;
  const same=o.records.find(x=>x.original===leaf(file.name)&&x.kind===fileKind(file.name)&&x.file?.size===file.size&&x.file?.lastModified===file.lastModified);
  if(same)return changeContentSlot(entries,o,same.index,slot);
  const current=o.records.find(x=>x.slot===slot);
  const next=entries.map(e=>({...e}));
  if(current){next[current.index]={file,path:file.name,role:match[1]==='script'?'text':'srt',assignment:slot};}
  else next.push({file,path:file.name,role:match[1]==='script'?'text':'srt',assignment:slot});
  return next;
}
export function subtitleText(s){return String(s).split(/\r?\n/).map(x=>x.trim()).filter(x=>x&&!/^\d+$/.test(x)&&!x.includes('-->')).join(' ').replace(/\s+/g,' ').trim();}
const stop=new Set('para como este esta esto ese esa esos esas una uno unos unas desde hasta sobre entre porque cuando donde quien quienes cual cuales todo toda todos todas pero tambien también tiene tienen puede pueden mucho mucha cada algo sido hace hacer eran estar ser son con por los las del que más mas sus sin hay and the for with that this from your are was were have has not you của và các những một được cho với này trong khi không có là để từ người về'.split(' '));
export function localEditorialDraft(source,platform,{format='reel'}={}){
  const text=String(source??'').replace(/\s+/g,' ').trim();
  if(text.length<20)return null;
  const words=text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu)??[],freq=new Map();
  for(const w of words)if(!stop.has(w))freq.set(w,(freq.get(w)??0)+1);
  const keywords=[...freq].sort((a,b)=>b[1]-a[1]).slice(0,5).map(([w])=>w);
  const sentences=text.match(/[^.!?]+[.!?]*/g)??[text];
  const hook=(sentences[0]??text).trim().slice(0,96);
  const topic=keywords.slice(0,2).join(' · ');
  const topicTitle=keywords.length?keywords[0][0].toUpperCase()+keywords[0].slice(1):hook;
  const title=platform==='youtube'?(topicTitle+' — '+hook):platform==='tiktok'?hook.slice(0,65):platform==='instagram'?hook.slice(0,80):hook;
  const description=(platform==='instagram'?'':platform==='tiktok'?'':platform==='youtube'?'En este video: ':'')+sentences.slice(0,platform==='tiktok'?1:3).join(' ').trim().slice(0,platform==='tiktok'?180:650)+(platform==='instagram'?'\n¿Qué opinas sobre este tema?':'');
  return {title:title.slice(0,100),description,hashtags:[...(platform==='youtube'&&format==='reel'?['#Shorts']:[]),...keywords.slice(0,platform==='tiktok'?4:5).map(x=>'#'+x)],tags:keywords,topic};
}
