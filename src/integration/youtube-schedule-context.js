// Official read-only data. No credentials, account names, raw responses or media returned.
const analyticsScope='https://www.googleapis.com/auth/yt-analytics.readonly';
const fail=code=>Object.assign(new Error(code),{code,status:400});
const dateOf=ms=>new Date(ms).toISOString().slice(0,10);
export async function readYoutubeScheduleContext({row,now=Date.now(),fetchImpl=globalThis.fetch}={}){
 const empty={provider:'youtube',analytics:{status:'unavailable',rows:[]},reservations:{status:'unavailable',items:[]},hourlyAudience:'unavailable'};
 if(!row?.token||row.accounts?.length!==1)return empty;
 const accountId=row.accounts[0].id;
 if(typeof accountId!=='string'||!/^[-_a-zA-Z0-9]{1,100}$/.test(accountId))return empty;
 const get=async(base,params)=>{
  const url=base+'?'+new URLSearchParams(params);
  let r;try{r=await fetchImpl(url,{headers:{Authorization:'Bearer '+row.token},redirect:'error',signal:AbortSignal.timeout(12000)});}catch{throw fail('PROVIDER_UNAVAILABLE');}
  if(!r.ok)throw fail(r.status===401?'TOKEN_EXPIRED':r.status===403?'PERMISSIONS_OR_API_MISSING':r.status===429?'RATE_LIMITED':'PROVIDER_REQUEST_FAILED');
  try{return await r.json();}catch{throw fail('PROVIDER_RESPONSE_INVALID');}
 };
 const dataApi='https://www.googleapis.com/youtube/v3/';
 let channel;
 try{
  const channels=await get(dataApi+'channels',{part:'id,contentDetails',mine:'true',maxResults:'50'});
  channel=channels.items?.find(x=>x.id===accountId);
  if(!channel)throw fail('CHANNEL_IDENTITY_MISMATCH');
 }catch(e){return {...empty,analytics:{status:e.code??'PROVIDER_REQUEST_FAILED',rows:[]},reservations:{status:e.code??'PROVIDER_REQUEST_FAILED',items:[]}};}
 const out={...empty};
 if(row.oauth?.scopes?.includes(analyticsScope)){
  try{
   const query=await get('https://youtubeanalytics.googleapis.com/v2/reports',{ids:'channel=='+accountId,startDate:dateOf(now-30*86400000),endDate:dateOf(now-86400000),dimensions:'day',metrics:'views,estimatedMinutesWatched,averageViewDuration',sort:'day'});
   const headers=query.columnHeaders?.map(x=>x.name);
   if(headers?.join(',')!=='day,views,estimatedMinutesWatched,averageViewDuration')throw fail('PROVIDER_RESPONSE_INVALID');
   const rows=(query.rows??[]).filter(x=>Array.isArray(x)&&/^\d{4}-\d{2}-\d{2}$/.test(x[0])&&x.slice(1).length===3&&x.slice(1).every(v=>typeof v==='number'&&Number.isFinite(v)&&v>=0)).map(([date,views,minutesWatched,averageViewDuration])=>({date,views,minutesWatched,averageViewDuration}));
   out.analytics={status:rows.length?'verified':'no_data',rows,source:'YouTube Analytics API',granularity:'day'};
  }catch(e){out.analytics={status:e.code??'PROVIDER_REQUEST_FAILED',rows:[]};}
 }else out.analytics={status:'MISSING_ANALYTICS_SCOPE',rows:[]};
 try{
  const uploads=channel.contentDetails?.relatedPlaylists?.uploads;
  if(!uploads)throw fail('PROVIDER_RESPONSE_INVALID');
  const list=await get(dataApi+'playlistItems',{part:'contentDetails',playlistId:uploads,maxResults:'50'});
  if(!Array.isArray(list.items))throw fail('PROVIDER_RESPONSE_INVALID');
  const ids=list.items.map(x=>x.contentDetails?.videoId).filter(x=>typeof x==='string'&&/^[-_a-zA-Z0-9]{1,100}$/.test(x));
  const videos=ids.length?await get(dataApi+'videos',{part:'status,snippet,statistics',id:ids.join(',')}):{items:[]};
  if(!Array.isArray(videos.items))throw fail('PROVIDER_RESPONSE_INVALID');
  const items=videos.items.filter(x=>x.snippet?.channelId===accountId&&x.status?.privacyStatus==='private'&&Number.isFinite(Date.parse(x.status.publishAt))&&Date.parse(x.status.publishAt)>now).map(x=>({network:'youtube',at:Date.parse(x.status.publishAt),officialId:x.id}));
  const samples=videos.items.filter(x=>x.snippet?.channelId===accountId&&x.status?.privacyStatus==='public').map(x=>({at:Date.parse(x.snippet.publishedAt),views:Number(x.statistics?.viewCount)})).filter(x=>Number.isFinite(x.at)&&Number.isFinite(x.views)&&x.views>=0&&x.at<now);
  out.history={status:samples.length?'verified':'no_data',samples,source:'YouTube Data API (vistas acumuladas por video)'};
  out.reservations={status:'verified_partial',items,source:'YouTube Data API',scanned:ids.length,morePages:!!list.nextPageToken};
 }catch(e){out.reservations={status:e.code??'PROVIDER_REQUEST_FAILED',items:[]};}
 return out;
}
