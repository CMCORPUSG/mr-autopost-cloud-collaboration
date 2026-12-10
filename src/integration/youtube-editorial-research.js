// Official read-only YouTube Data API. No scraping and no extra API key.
const fail=code=>Object.assign(new Error(code),{code,status:409});
const idOk=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{11}$/.test(id);
export async function readYoutubeEditorialResearch({row,accountId,analysis,language=null,regionCode=null,fetchImpl=globalThis.fetch,now=Date.now,signal}={}){
 if(!row?.token||!row.accounts?.some(a=>String(a.id)===String(accountId)))throw fail('YOUTUBE_RESEARCH_ACCOUNT_REQUIRED');
 const query=(analysis?.extractedTerms??[]).filter(x=>typeof x==='string').slice(0,5).join(' ').slice(0,160).trim();
 if(!query)throw fail('YOUTUBE_RESEARCH_TERMS_REQUIRED');
 const langOk=['es','en','vi'].includes(String(language||'').toLowerCase())?String(language).toLowerCase():null;
 const regionOk=/^[A-Z]{2}$/.test(String(regionCode||''))?String(regionCode):null;
 const get=async(path,params)=>{
  if(signal?.aborted)throw fail('AGENT_CANCELLED');
  let res;try{res=await fetchImpl('https://www.googleapis.com/youtube/v3/'+path+'?'+new URLSearchParams(params),{headers:{Authorization:'Bearer '+row.token},redirect:'error',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(15000)]):AbortSignal.timeout(15000)});}catch{throw fail('YOUTUBE_RESEARCH_UNAVAILABLE');}
  if(!res.ok)throw fail(res.status===401?'YOUTUBE_RESEARCH_TOKEN_EXPIRED':res.status===403||res.status===429?'YOUTUBE_RESEARCH_PERMISSION_OR_QUOTA':'YOUTUBE_RESEARCH_REQUEST_FAILED');
  try{const data=await res.json();if(!Array.isArray(data.items))throw Error();return data;}catch{throw fail('YOUTUBE_RESEARCH_RESPONSE_INVALID');}
 };
 const mine=await get('channels',{part:'id',mine:'true',maxResults:'50'});
 if(!mine.items.some(x=>x.id===accountId))throw fail('YOUTUBE_RESEARCH_ACCOUNT_MISMATCH');
 const searchParams={part:'snippet',type:'video',q:query,maxResults:'8',order:'relevance',safeSearch:'moderate',publishedAfter:new Date(now()-90*86400000).toISOString()};
 if(langOk)searchParams.relevanceLanguage=langOk;
 if(regionOk)searchParams.regionCode=regionOk;
 const search=await get('search',searchParams);
 let ids=[...new Set(search.items.map(x=>x.id?.videoId).filter(idOk))];
 const fallbackQuery=(analysis?.nicheTerms??[]).filter(x=>typeof x==='string').slice(0,5).join(' ').slice(0,160).trim();
 if(ids.length<3&&fallbackQuery&&fallbackQuery.toLowerCase()!==query.toLowerCase()){
  try{
   const secParams={...searchParams,q:fallbackQuery};
   const sec=await get('search',secParams);
   ids=[...new Set([...ids,...sec.items.map(x=>x.id?.videoId).filter(idOk)])].slice(0,10);
  }catch{}
 }
 const video=ids.length?await get('videos',{part:'snippet,statistics,status,contentDetails',id:ids.join(',')}):{items:[]};
 const count=v=>typeof v==='string'&&/^\d+$/.test(v)&&Number.isSafeInteger(Number(v))?Number(v):null;
 const results=video.items.filter(x=>ids.includes(x.id)&&x.status?.privacyStatus==='public').map(x=>({videoId:x.id,url:'https://www.youtube.com/watch?v='+x.id,title:String(x.snippet?.title??'').slice(0,200),channelTitle:typeof x.snippet?.channelTitle==='string'&&x.snippet.channelTitle.trim()?x.snippet.channelTitle.trim().slice(0,120):null,channelId:x.snippet?.channelId??null,publishedAt:x.snippet?.publishedAt??null,duration:x.contentDetails?.duration??null,tags:Array.isArray(x.snippet?.tags)?x.snippet.tags.slice(0,8):[],views:count(x.statistics?.viewCount),likes:count(x.statistics?.likeCount),comments:count(x.statistics?.commentCount)}));
 return {status:'verified',source:'YouTube Data API',query,language:langOk||'multi',region:regionOk||'global',windowDays:90,retrievedAt:new Date(now()).toISOString(),results,note:'Resultados de búsqueda por relevancia y métricas públicas acumuladas; no son volumen de búsqueda ni prueba de hechos. Un resultado vacío es válido.'};
}
