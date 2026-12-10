import { esc, card, kpi, button, table, empty, notice, platformLogo, formatDelta } from './components.js';
import { t, formatNumber, formatDate, getBcp47Locale } from './i18n/index.js';
export const METRICS = { followers: ['Seguidores / suscriptores','cuentas'], posts: ['Publicaciones','publicaciones'], views: ['Visualizaciones acumuladas','vistas'] };
const metricLabel = (k) => k === 'followers' ? t('dashboard.followersKpi') : k === 'posts' ? t('channels.postsKpi') : t('dashboard.viewsKpi');
const SERIES = [['facebook','Facebook','#1877F2'],['instagram','Instagram','#E1306C'],['tiktok','TikTok','#14B8A6'],['youtube','YouTube','#FF0033']];
const DAY=86400000;
const num=v=>Number.isFinite(v)?formatNumber(v,{maximumFractionDigits:2}):t('common.nd');
const date=(ts,tz='America/Lima')=>new Date(ts).toLocaleDateString(getBcp47Locale(),{timeZone:tz,day:'2-digit',month:'2-digit',year:'numeric'});
const stamp=(ts,tz='America/Lima')=>formatDate(ts,{timeZone:tz});
const zoneDay=(ts,tz='America/Lima')=>new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(ts));
const startDay=(d,tz='America/Lima')=>{if(typeof d!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(d))return NaN;const utcGuess=Date.parse(d+'T00:00:00Z');if(!Number.isFinite(utcGuess))return NaN;const zParts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(new Date(utcGuess)).map(p=>[p.type,p.value]));const zAsUtc=Date.UTC(+zParts.year,+zParts.month-1,+zParts.day,+zParts.hour%24,+zParts.minute,+zParts.second);return utcGuess+(utcGuess-zAsUtc);};
const diff=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)?(a>=b?'+':'')+num(a-b):t('common.nd');
const pct=(a,b)=>Number.isFinite(a)&&b>0?num(a/b*100)+' %':t('common.nd');

export function range(period,customStart,customEnd,now=Date.now(),timeZone='America/Lima'){
 const today=zoneDay(now,timeZone), end=startDay(today,timeZone)+DAY;
 if(period==='custom'){const a=startDay(customStart,timeZone),b=startDay(customEnd,timeZone)+DAY;if(Number.isFinite(a)&&Number.isFinite(b)&&a<b&&b<=end)return {start:a,end:b,valid:true};return {start:end-DAY,end,valid:false};}
 const n=period==='today'?1:[7,30,90].includes(Number(period))?Number(period):30;
 return {start:end-n*DAY,end,valid:true};
}

export function history(account,key){
 const map=new Map();
 for(const h of account.history??[]){const at=Date.parse(h.at??'');if(Number.isFinite(at)&&Number.isFinite(h[key])&&h[key]>=0)map.set(at,{at,value:h[key]});}
 return [...map.values()].sort((a,b)=>a.at-b.at);
}

function samples(account,key,r){return history(account,key).filter(h=>h.at>=r.start&&h.at<r.end);}

export function comparePeriod(account,key,r){
 const current=samples(account,key,r), previous=samples(account,key,{start:r.start-(r.end-r.start),end:r.start});
 const a=current.at(-1),b=previous.at(-1);
 return {value:a?.value??null,previous:b?.value??null,at:a?.at??null,previousAt:b?.at??null,count:current.length};
}

function point({series,label,metric,value,share='N/D',delta='N/D',difference='N/D',period,format=''}){
 const d={series,label,metric,value:num(value),share,delta,diff:difference,unit:'',period,format};
 return 'tabindex="0" data-chart-point="1" '+Object.entries(d).map(([k,v])=>`data-${k}="${esc(v)}"`).join(' ')+` aria-label="${esc(series+' · '+label+' · '+metric+': '+num(value))}"`;
}

function shell(id,body,summary){return `<div class="chart-shell" data-chart-shell="${esc(id)}"><div class="chart-float" role="tooltip" hidden></div>${body}<p class="chart-tooltip sr" role="status">Pasa el mouse, toca o enfoca un punto para ver su medición.</p><p class="chart-summary">${esc(summary)}</p></div>`;}

function legend(accounts,hidden){
 return `<div class="legend legend--buttons">${SERIES.map(([k,label],idx)=>accounts.some(a=>a.platform===k)?`<button type="button" class="legend-toggle ${hidden.has(k)?'is-off':''}" data-action="chart-toggle:${k}" aria-pressed="${!hidden.has(k)}"><i class="sw sw--${idx}"></i>${label}</button>`:'').join('')}</div>`;
}

function chartScale(values){
 if(!values.length)return {lo:0,hi:1};
 const min=Math.min(...values),max=Math.max(...values);
 if(min===max)return {lo:0,hi:Math.max(1,max)};
 const pad=(max-min)*.08;
 return {lo:Math.max(0,Math.floor(min-pad)),hi:Math.max(1,Math.ceil(max+pad))};
}

function trend(accounts,key,r,hidden,id){
 const list=SERIES.filter(([k])=>!hidden.has(k)).map(([k,label,color])=>({k,label,color,data:accounts.filter(a=>a.platform===k).flatMap(a=>samples(a,key,r))})).filter(s=>s.data.length);
 const values=list.flatMap(s=>s.data.map(p=>p.value));
 const lg=legend(accounts,hidden);
 if(!values.length)return lg+empty('No hay mediciones oficiales de esta métrica en el periodo seleccionado.');
 const W=760,H=300,left=70,right=22,top=22,base=H-42;
 const {lo,hi}=chartScale(values);
 const x=t=>left+(t-r.start)/(r.end-r.start)*(W-left-right);
 const y=v=>base-(v-lo)/(hi-lo)*(base-top);
 const grid=Array.from({length:5},(_,i)=>{const f=i/4,yy=base-f*(base-top);return `<line class="chart-grid" x1="${left}" x2="${W-right}" y1="${yy}" y2="${yy}"/><text class="axis" x="${left-8}" y="${yy+4}" text-anchor="end">${esc(num(lo+f*(hi-lo)))}</text>`;}).join('');
 const ticks=Math.min(5,Math.round((r.end-r.start)/DAY));
 const labels=Array.from({length:ticks+1},(_,i)=>{const t=Math.min(r.end-1,r.start+(r.end-r.start)*i/ticks);return `<text class="axis" x="${x(t)}" y="${H-12}" text-anchor="${i===0?'start':i===ticks?'end':'middle'}">${esc(date(t).slice(0,5))}</text>`;}).join('');
 const lines=list.map(s=>{
   const paths=[];let part=[];
   for(const p of s.data){if(part.length&&p.at-part.at(-1).at>2*DAY){paths.push(part);part=[];}part.push(p);}if(part.length)paths.push(part);
   const polys=paths.filter(p=>p.length>1).map(p=>`<polyline fill="none" stroke="${s.color}" stroke-width="2.8" stroke-linejoin="round" points="${p.map(h=>`${x(h.at)},${y(h.value)}`).join(' ')}"/>`).join('');
   const dots=s.data.map((p,i)=>{const prev=s.data[i-1];return `<circle class="chart-point official-point" ${point({series:s.label,label:stamp(p.at),metric:METRICS[key][0],value:p.value,delta:formatDelta(p.value,prev?.value),difference:diff(p.value,prev?.value),period:'Medición oficial · Lima',format:prev?'Comparado con '+stamp(prev.at):'Primera medición del periodo'})} cx="${x(p.at)}" cy="${y(p.value)}" r="4.5" fill="${s.color}" stroke="var(--panel)" stroke-width="1.4"/>`;}).join('');
   return polys+dots;
 }).join('');
 const summary=list.map(s=>`${s.label}: última ${num(s.data.at(-1).value)} · ${s.data.length} mediciones`).join(' | ');
 return shell(id,lg+`<svg class="chart chart--interactive official-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(METRICS[key][0])}">${grid}${lines}${labels}</svg>`,summary+' · Sin interpolar datos ausentes; variación frente a la medición anterior.');
}

function platformRowsReal(accounts,key,r,id){
 const items=SERIES.map(([k,label,color])=>({k,label,color,a:accounts.find(a=>a.platform===k)})).map(s=>({...s,...(s.a?comparePeriod(s.a,key,r):{value:null,previous:null,at:null})}));
 const known=items.filter(s=>Number.isFinite(s.value)), total=known.reduce((n,s)=>n+s.value,0),max=Math.max(1,...known.map(s=>s.value));
 return shell(id,`<div class="platform-rows">${items.map(s=>{
 const measured=Number.isFinite(s.value);
 return `<div class="platform-row2 ${measured?'chart-point':''}" ${measured?point({series:s.label,label:stamp(s.at),metric:METRICS[key][0],value:s.value,share:pct(s.value,total),delta:formatDelta(s.value,s.previous),difference:diff(s.value,s.previous),period:'Última medición del periodo',format:s.previousAt?'Periodo anterior: '+stamp(s.previousAt):'Sin periodo anterior comparable'}):''}><div class="platform-row2__head">${platformLogo(s.k,s.label)}<span class="platform-row2__name">${s.label}</span><strong>${num(s.value)}</strong><small>${esc(formatDelta(s.value,s.previous))}</small></div>${measured?`<svg class="platform-track platform-track--lg" viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true"><rect class="platform-bg" width="100" height="8" rx="4"/><rect fill="${s.color}" width="${s.value/max*100}" height="8" rx="4"/></svg><small>Participación entre redes con dato: ${pct(s.value,total)} · ${esc(date(s.at))}</small>`:'<small>Sin dato oficial en el periodo.</small>'}</div>`;}).join('')}</div>`,`${known.length}/4 redes con mediciones. Participación sobre datos disponibles, no sobre redes ausentes; las definiciones de vistas pueden diferir.`);
}

function weekly(accounts,key,r,hidden,id){
 const weeks=[];let e=r.end;while(e>r.start&&weeks.length<14){const s=Math.max(r.start,e-7*DAY);weeks.unshift({start:s,end:e});e=s;}
 const selected=SERIES.filter(([k])=>!hidden.has(k)&&accounts.some(a=>a.platform===k));
 const entries=weeks.map(w=>selected.map(([k,label,color])=>({label,color,...comparePeriod(accounts.find(a=>a.platform===k),key,w)})));
 const known=entries.flat().filter(x=>Number.isFinite(x.value));if(!known.length)return empty('Sin mediciones semanales para esta métrica.');
 const W=760,H=260,left=70,base=H-42,top=20,max=Math.max(1,...known.map(p=>p.value)),gw=(W-left-20)/weeks.length,bw=Math.min(32,(gw-8)/Math.max(1,selected.length));
 const grid=Array.from({length:5},(_,i)=>{const yy=base-(base-top)*i/4;return `<line class="chart-grid" x1="${left}" x2="${W-20}" y1="${yy}" y2="${yy}"/><text class="axis" x="${left-8}" y="${yy+4}" text-anchor="end">${esc(num(max*i/4))}</text>`;}).join('');
 const bars=entries.map((row,i)=>row.map((p,j)=>{if(!Number.isFinite(p.value))return '';const h=p.value/max*(base-top),x=left+i*gw+(gw-row.length*bw)/2+j*bw;return `<rect class="chart-point official-point" ${point({series:p.label,label:stamp(p.at),metric:METRICS[key][0],value:p.value,delta:formatDelta(p.value,p.previous),difference:diff(p.value,p.previous),period:'Última medición del bloque semanal',format:p.previousAt?'Anterior: '+stamp(p.previousAt):'Sin periodo anterior comparable'})} x="${x}" y="${base-h}" width="${Math.max(2,bw-2)}" height="${Math.max(1,h)}" rx="3" fill="${p.color}"/>`;}).join('')).join('');
 const labels=weeks.map((w,i)=>`<text class="axis" x="${left+(i+.5)*gw}" y="${H-12}" text-anchor="middle">${esc(date(w.end-1).slice(0,5))}</text>`).join('');
 return shell(id,`<svg class="chart chart--interactive official-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Evolución semanal">${grid}${bars}${labels}</svg>`, 'Última medición disponible de cada bloque de hasta 7 días. No se suman contadores acumulados; los huecos no son ceros.');
}

export function renderOfficialAnalytics({accounts,stats,brand,busy=false,detail=false,now=Date.now(),timeZone='America/Lima'}){
 const key=Object.hasOwn(METRICS,stats.officialMetric)?stats.officialMetric:'views';
 const r=range(stats.period,stats.officialStart,stats.officialEnd,now,timeZone);
 const hidden=stats.hidden??new Set(), focus=stats.officialPlatform??'all';
 const filtered=accounts.filter(a=>focus==='all'||a.platform===focus);
 const charts=filtered.filter(a=>!hidden.has(a.platform));
 const summary=Object.entries(METRICS).map(([k])=>{const known=accounts.filter(a=>Number.isFinite(a[k]));return kpi(metricLabel(k),known.length?num(known.reduce((n,a)=>n+a[k],0)):t('common.nd'),t('dashboard.networksWithData',{count:known.length}));}).join('');
 const periods=[['today',t('analytics.periodToday')],['7',t('analytics.period7d')],['30',t('analytics.period30d')],['90','90'],['custom',t('analytics.periodCustom')]];
 const controls=`<div class="official-stats-tools"><div class="segmented" role="group" aria-label="Periodo">${periods.map(([v,l])=>`<button type="button" data-action="stats-period:${v}" aria-pressed="${stats.period===v}">${esc(l)}</button>`).join('')}</div>${stats.period==='custom'?`<div class="row"><label>Start <input type="date" id="officialStatsStart" max="${zoneDay(now,timeZone)}" value="${esc(stats.officialStart??zoneDay(now-29*DAY,timeZone))}"></label><label>End <input type="date" id="officialStatsEnd" max="${zoneDay(now,timeZone)}" value="${esc(stats.officialEnd??zoneDay(now,timeZone))}"></label></div>`:''}<div class="row"><label class="compact-filter">Metric <select id="officialStatsMetric">${Object.entries(METRICS).map(([k])=>`<option value="${k}" ${key===k?'selected':''}>${esc(metricLabel(k))}</option>`).join('')}</select></label><label class="compact-filter">Platform <select id="officialStatsPlatform">${[['all',t('common.all')],...SERIES].map(([k,l])=>`<option value="${k}" ${focus===k?'selected':''}>${esc(l)}</option>`).join('')}</select></label></div><p class="hint">${esc(date(r.start,timeZone))} – ${esc(date(r.end-1,timeZone))} · ${esc(timeZone)}</p></div>`;
 const comparisons=charts.map(a=>{const p=comparePeriod(a,key,r);return [platformLogo(a.platform),esc(a.name),num(p.value),num(p.previous),esc(diff(p.value,p.previous)),esc(formatDelta(p.value,p.previous))];});
 const known=charts.map(a=>({a,...comparePeriod(a,key,r)})).filter(p=>Number.isFinite(p.value));
 const findings=known.filter(p=>Number.isFinite(p.previous)).map(p=>'<div class="stat-insight"><strong>'+esc(p.a.name)+'</strong><span>'+esc(diff(p.value,p.previous))+' · '+esc(formatDelta(p.value,p.previous))+'</span></div>');
 const coverage=filtered.map(a=>'<div class="stat-coverage-row">'+platformLogo(a.platform)+'<div><strong>'+esc(a.name)+'</strong><small>'+esc(a.lastSyncedAt?stamp(Date.parse(a.lastSyncedAt),timeZone):t('common.noData'))+'</small></div><span>'+['followers','posts','views'].filter(k=>Number.isFinite(a[k])).length+'/3</span></div>').join('');
 const insights=(findings.length?findings.join(''):'<p class="hint">'+esc(t('common.noData'))+'</p>')+'<p class="hint">'+known.length+'/'+filtered.length+'</p>';
 return '<div class="focused-stats"><div class="kpis bento-kpis">'+summary+'</div>'+controls+(!r.valid?notice('Invalid date range','warn'):'')+'<div class="dash-grid official-analytics"><div class="span-8">'+card(t('analytics.trendTitle'),trend(filtered,key,r,hidden,'official-trend'))+'</div><div class="span-4">'+card(t('dashboard.networkPerformance'),platformRowsReal(charts,key,r,'official-platforms'))+'</div><div class="span-7">'+card(t('analytics.title'),comparisons.length?table([t('transfers.tableNetwork'),t('channels.brandName'),t('common.all'),'Prev','Diff','%'],comparisons):empty(t('common.noData')))+'</div><div class="span-5">'+card(t('analytics.findingsTitle'),insights)+'</div></div><details class="stats-coverage-details"><summary>'+esc(t('analytics.heatmapTitle'))+'</summary><div class="stat-coverage-list">'+(coverage||empty(t('common.noData')))+'</div><p class="hint">'+esc(t('analytics.subtitle'))+'</p></details><div class="exec-footer"><span>'+esc(timeZone)+'</span>'+button(t('channels.refreshStats'),{accion:'brand-refresh:'+brand.id,disabled:busy})+'</div></div>';
}
