// Provisional schedule, not an official reservation. No media bytes or credentials are persisted.
export const LIMA_ZONE='America/Lima';
export const INITIAL_POLICY=Object.freeze({
 facebook:Object.freeze({start:8*60,end:22*60,gap:55}),
 instagram:Object.freeze({start:9*60,end:22*60,gap:65}),
 tiktok:Object.freeze({start:10*60,end:23*60,gap:55}),
 youtube:Object.freeze({start:9*60,end:21*60,gap:75})
});
const day=86400000;
export function zonedDateTimeToUtcMs(dateStr,timeStr='00:00',timeZone=LIMA_ZONE){
 if(typeof dateStr!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(dateStr))return NaN;
 if(typeof timeStr!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(timeStr))return NaN;
 const utcGuess=Date.parse(`${dateStr}T${timeStr}:00Z`);
 if(!Number.isFinite(utcGuess))return NaN;
 try{
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(new Date(utcGuess)).map(p=>[p.type,p.value]));
  const zAsUtc=Date.UTC(+parts.year,+parts.month-1,+parts.day,+parts.hour%24,+parts.minute,+parts.second);
  const first=utcGuess+(utcGuess-zAsUtc);
  // Second pass handles DST transition boundaries accurately.
  const parts2=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(new Date(first)).map(p=>[p.type,p.value]));
  const zAsUtc2=Date.UTC(+parts2.year,+parts2.month-1,+parts2.day,+parts2.hour%24,+parts2.minute,+parts2.second);
  return utcGuess+(first-zAsUtc2);
 }catch{return NaN;}
}
export function limaDate(now=Date.now(),offset=0,timeZone=LIMA_ZONE){
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(now)).map(p=>[p.type,p.value]));
 return new Date(Date.UTC(+parts.year,+parts.month-1,+parts.day)+offset*day).toISOString().slice(0,10);
}
export function validDate(value,now=Date.now(),timeZone=LIMA_ZONE){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
 const t=zonedDateTimeToUtcMs(value,'00:00',timeZone);
 return Number.isFinite(t)&&limaDate(t,0,timeZone)===value&&value>=limaDate(now,0,timeZone);
}
export const OPTIONAL_ISSUES=new Set(['SIN_PORTADA','SIN_SRT_ES','SIN_SRT_EN','CAR_SIN_PORTADA','SRT_GRANDE','SRT_INVALIDO','SRT_INVALID','IMAGENES_FALTAN','IMAGENES_RANGO']);
export function batchBlockers(rec,pieces){
 const fatal=(rec?.issues??[]).filter(i=>i.nivel==='error'&&!OPTIONAL_ISSUES.has(i.codigo)&&!String(i.codigo).startsWith('SRT_'));
 if(!pieces.some(p=>p.networks.length))return [...fatal,{codigo:'NO_DESTINATION',mensaje:'Selecciona al menos una red de destino.'}];
 return fatal;
}
export function incompatibility(p,network,{allowYoutubeCommunity=false}={}){
 if(!p.hasMedia)return 'Archivo original no disponible';
 if(p.format==='photos'&&network==='youtube'&&!allowYoutubeCommunity)return 'Carrusel de imágenes no admitido en YouTube';
 if(p.format==='photos'&&(p.slideCount<2||p.slideCount>(network==='instagram'||network==='youtube'?10:35)||p.slideGap))return 'Carrusel incompleto o con más imágenes de las admitidas';
 if(p.format==='video'&&p.profileBlocks?.includes(network))return 'El video no cumple el perfil de esta red';
 return null;
}
/**
 * Horas preferidas a partir de TUS videos publicados (vistas acumuladas, >= 7 días de antigüedad). Exige al menos 12 videos
 * y 3 horas distintas con 3 o más cada una; si no, no hay preferencia. Es una correlación, no una predicción.
 */
export function hourPreference(samples=[],now=Date.now(),timeZone=LIMA_ZONE){
 const usable=samples.filter(x=>now-x.at>=7*day);
 const hour=at=>Number(new Intl.DateTimeFormat('en-GB',{timeZone,hour:'2-digit',hourCycle:'h23'}).format(at));
 const buckets=new Map();for(const x of usable){const h=hour(x.at);if(!buckets.has(h))buckets.set(h,[]);buckets.get(h).push(x.views);}
 const median=v=>{const a=[...v].sort((x,y)=>x-y),m=Math.floor(a.length/2);return a.length%2?a[m]:(a[m-1]+a[m])/2;};
 const ranked=[...buckets].filter(([,v])=>v.length>=3).map(([h,v])=>({hour:h,median:median(v),count:v.length})).sort((a,b)=>b.median-a.median||a.hour-b.hour);
 if(usable.length<12||ranked.length<3)return {basis:'provisional',hours:[],samples:usable.length};
 return {basis:'history',hours:ranked.slice(0,3).map(x=>x.hour),samples:usable.length};
}
export function buildSchedule({pieces,date,connections=[],occupied=[],now=Date.now(),policy=INITIAL_POLICY,preferred={},allowYoutubeCommunity=false,timeZone=LIMA_ZONE}){
 if(!validDate(date,now,timeZone))throw Error('Fecha no válida o anterior a hoy.');
 const midnight=zonedDateTimeToUtcMs(date,'00:00',timeZone),rows=[];
 for(const [network,rule] of Object.entries(policy)){
  const selected=pieces.filter(p=>p.networks.includes(network));
  const conn=connections.find(c=>c.provider===network);
  const taken=occupied.filter(o=>o.network===network&&Number.isFinite(o.at)).map(o=>o.at);
  const floor=Math.max(midnight+rule.start*60000,Math.ceil((now+16*60000)/300000)*300000);
  const ceiling=midnight+rule.end*60000;
  // Even spacing per platform; never move a post outside the chosen day or collide with a known booking.
  const usable=selected.filter(p=>!incompatibility(p,network,{allowYoutubeCommunity}));
  const spread=usable.length>1?Math.max(rule.gap*60000,Math.floor((ceiling-floor)/(usable.length-1)/300000)*300000):0;
  let previous=null,i=-1;
  selected.forEach(p=>{
   const blockers=[],why=incompatibility(p,network,{allowYoutubeCommunity});
   if(why){rows.push({id:p.key+'-'+network,key:p.key,network,at:null,format:p.format,label:p.label,blockers:[why],incompatible:true,state:'blocked',reason:'Excluido: no se reserva horario para un destino incompatible.'});return;}
   i++;
   const assisted=p.format==='photos'&&network==='youtube'&&allowYoutubeCommunity;
   if(!assisted&&(conn?.capabilities?.publish!=='available'||!conn?.accountId||conn?.power!=='ON'))blockers.push('Publicación oficial no habilitada');
   const latest=ceiling-Math.max(0,usable.length-i-1)*rule.gap*60000;
   const free=t=>t>=floor&&t<=ceiling&&!taken.some(x=>Math.abs(x-t)<rule.gap*60000);
   const best=(preferred[network]??[]).map(h=>midnight+h*3600000).find(free);
   let at=best??Math.max(Math.min(floor+i*spread,latest),previous===null?floor:previous+rule.gap*60000);
   while(at<=ceiling&&taken.some(t=>Math.abs(t-at)<rule.gap*60000))at+=300000;
   if(at>ceiling){at=null;blockers.push('Sin horario libre en el día seleccionado');}
   if(at!==null){taken.push(at);if(best===undefined)previous=at;}
   rows.push({id:p.key+'-'+network,key:p.key,network,at,format:p.format,label:p.label,blockers,assisted,state:blockers.length?'blocked':'draft',reason:assisted?'YT-02 · Publicación asistida en YouTube Comunidad (sin API oficial de carrusel).':best!==undefined?'Hora con mejor mediana de vistas en tus videos anteriores (correlación, no garantía). Separación de '+rule.gap+' min.':'Distribución provisional por plataforma; separación de '+rule.gap+' min y conflictos conocidos evitados. Sin estadísticas por hora.'});
  });
 }
 return rows.sort((a,b)=>(a.at??Infinity)-(b.at??Infinity)||a.id.localeCompare(b.id));
}


// ---- Edición opcional, conflictos, preparación editorial y entrega al motor de publicación ----
const HM=/^([01]\d|2[0-3]):[0-5]\d$/;
export const EDITORIAL_FIELDS=Object.freeze([['hook','Gancho'],['cta','Llamada a la acción'],['keywords','Palabras clave'],['seoTags','Etiquetas SEO'],['strategy','Estrategia'],['justification','Justificación']]);
export const atFor=(date,time,timeZone=LIMA_ZONE)=>HM.test(time??'')?zonedDateTimeToUtcMs(date,time,timeZone):null;

export const PLATFORM_MIN_SCHEDULE_MINUTES = Object.freeze({ facebook: 10, instagram: 15, tiktok: 15, youtube: 15 });

export const firstValidScheduleAt = (network, now = Date.now()) => {
  const mins = (PLATFORM_MIN_SCHEDULE_MINUTES[network] ?? 15) + 2;
  return now + mins * 60000;
};

/** Aplica ediciones manuales opcionales (fecha, hora en zona activa, inmediato y visibilidad) sin alterar la propuesta original ni re-ejecutar IAs. */
export function applyEdits(rows,edits=new Map(),date,timeZone=LIMA_ZONE){
 return rows.map(r=>{
  const e=edits.get(r.id);if(!e)return r;
  const targetDate=e.date||date;
  const at=e.immediate?null:(e.time&&targetDate?atFor(targetDate,e.time,timeZone):null);
  return {...r,at:e.immediate?null:(at??r.at),customDate:e.date||r.customDate||null,immediate:Boolean(e.immediate),visibility:e.visibility||r.visibility||'public',excluded:Boolean(e.excluded),playlistId:e.playlistId||r.playlistId||null,edited:true};
 }).sort((a,b)=>((a.immediate?0:(a.at??Infinity))-(b.immediate?0:(b.at??Infinity)))||a.id.localeCompare(b.id));
}
/** Texto efectivo de un destino: lo editado a mano manda sobre la IA; nunca se inventa lo que falta. */
export function effectiveCopy(id,copies=new Map(),edits=new Map()){
 const base=copies.get(id),e=edits.get(id);
 if(!base&&!(e&&(e.title||e.description||e.hashtags)))return null;
 const out={...(base??{})};
 for(const k of ['title','description'])if(typeof e?.[k]==='string'&&e[k].trim())out[k]=e[k].trim();
 if(typeof e?.hashtags==='string'&&e.hashtags.trim())out.hashtags=e.hashtags.trim().split(/\s+/).filter(h=>/^#[\p{L}\p{N}_]{1,60}$/u.test(h)).slice(0,15);
 return out;
}
/** Conflictos tras recalcular o editar: misma red demasiado junta, choque con una reserva conocida o fuera de la ventana. */
export function findConflicts(rows,{occupied=[],date,now=Date.now(),policy=INITIAL_POLICY,timeZone=LIMA_ZONE}={}){
 const out=new Map(),add=(id,m)=>{const l=out.get(id)??[];if(!l.includes(m))l.push(m);out.set(id,l);};
 const timed=rows.filter(r=>r.at!==null&&!r.immediate&&!r.excluded);
 for(const r of timed){
  const rule=policy[r.network];
  const minLeadMs=(PLATFORM_MIN_SCHEDULE_MINUTES[r.network]??15)*60000;
  if(r.at<=now+minLeadMs)add(r.id,'La hora ya pasó o está dentro del plazo mínimo ('+(minLeadMs/60000)+' min) requerido por '+r.network+'.');
  if(!r.customDate&&date&&limaDate(r.at,0,timeZone)!==date)add(r.id,'La hora cae fuera del día seleccionado.');
  if(occupied.some(o=>o.network===r.network&&Number.isFinite(o.at)&&Math.abs(o.at-r.at)<rule.gap*60000))add(r.id,'Choca con una publicación ya programada en la plataforma.');
  for(const q of timed)if(q.id!==r.id&&q.network===r.network&&Math.abs(q.at-r.at)<rule.gap*60000)add(r.id,'Demasiado cerca de otra publicación de la misma red (mínimo '+rule.gap+' min).');
 }
 return out;
}
/** Redes en las que dos destinos de la misma pieza repiten exactamente título y descripción. */
export function duplicatedCopy(rows,copies=new Map(),edits=new Map()){
 const seen=new Map(),dup=new Set();
 for(const r of rows){
  const c=effectiveCopy(r.id,copies,edits);if(!c?.title||!c?.description)continue;
  const k=r.key+'\n'+c.title.trim().toLowerCase()+'\n'+c.description.trim().toLowerCase();
  if(seen.has(k)){dup.add(r.id);dup.add(seen.get(k));}else seen.set(k,r.id);
 }
 return dup;
}
export const CATEGORIES=Object.freeze({ready:'Listo para programar',permission:'Pendiente de permisos',incompatible:'Incompatible',info:'Pendiente de información',conflict:'Con conflicto'});
/**
 * Clasifica cada destino. `destinations` es lo que confirma el SERVIDOR por red (cuenta oficial y referencia de autorización);
 * `identities` son las huellas SHA-256 por pieza; `planned` la cuenta que tenía cada red al planificar.
 */
export function classifyRows({rows=[],copies=new Map(),edits=new Map(),conflicts=new Map(),destinations=[],identities=new Map(),planned=new Map(),requirement=null}={}){
 const seen=new Map(),dupText=duplicatedCopy(rows,copies,edits);
 return rows.map(r=>{
  const out=(category,reason)=>({id:r.id,row:r,category,reason});
  if(r.excluded)return out('incompatible','Excluida manualmente del lote.');
  if(r.incompatible)return out('incompatible',r.blockers.join(' · '));
  const dest=destinations.find(d=>d.network===r.network),identity=identities.get(r.key);
  if(planned.has(r.network)&&dest&&planned.get(r.network)!==dest.officialAccountId)return out('permission','La cuenta de destino cambió después de planificar: cancela el lote y vuelve a aprobarlo para revisar la cuenta nueva.');
  if(!dest?.authorized||!dest.officialAccountId)return out('permission',dest?.reason??'Sin permiso de publicación confirmado por el servidor.');
  if(!identity?.pieceId)return out('info','Falta la huella SHA-256 de los originales.');
  const sameContent=r.network+'|'+identity.pieceId;
  if(seen.has(sameContent))return out('incompatible','Contenido duplicado de «'+seen.get(sameContent)+'» para la misma cuenta.');
  seen.set(sameContent,r.label);
  const c=effectiveCopy(r.id,copies,edits);
  if(!c?.title||!c?.description)return out('info','Falta título o descripción.');
  if(r.at===null)return out('conflict','Sin horario libre en el día seleccionado.');
  if(conflicts.has(r.id))return out('conflict',conflicts.get(r.id).join(' '));
  if(dupText.has(r.id))return out('info','Repite el mismo texto que otra red.');
  const missing=requirement?.(r,c);if(missing)return out('info',missing);
  return out('ready','');
 });
}
/**
 * La ejecución aprueba SOLO el subconjunto listo; los demás quedan excluidos a la vista, nunca eliminados.
 * Requiere que el servidor confirme el motor y consentimiento explícito de ese subconjunto.
 */
export function executionGate({classified=[],publishEngine=false,accepted=false,busy=false}={}){
 const eligible=classified.filter(x=>x.category==='ready'),excluded=classified.filter(x=>x.category!=='ready');
 const reasons=[];
 if(busy)reasons.push('El cronograma todavía se está preparando.');
 if(publishEngine!==true)reasons.push('El motor de publicación real aún no está disponible en el servidor.');
 if(!eligible.length)reasons.push('Todavía no hay ningún destino listo para programar.');
 else if(!accepted)reasons.push('Confirma que apruebas programar los '+eligible.length+' destinos compatibles.');
 return {enabled:reasons.length===0,reasons,eligible,excluded};
}
