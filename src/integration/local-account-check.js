// Explicit local-only read-only verification. No tokens retained, returned, logged or written to disk.
const fail=code=>Object.assign(new Error(code),{code,status:400});
const optNum=v=>{if(v===null||v===undefined||v==='')return null;const n=Number(v);return Number.isFinite(n)&&n>=0?n:null;};
const optHandle=v=>{if(typeof v!=='string'||!v.trim())return null;const s=v.trim();return s.startsWith('@')?s:'@'+s;};
const optUrl=v=>typeof v==='string'&&/^https:\/\/[^\s"'<>]{8,2048}$/.test(v)?v:null;

export async function verifyLocalAccount({platform,token,version='v27.0',includeProfile=false}={},fetchImpl=globalThis.fetch){
  if(!['facebook','instagram','youtube'].includes(platform)||typeof token!=='string'||token.length<12||token.length>8192||/[\s\x00-\x1f]/.test(token))throw fail('INVALID_ACCOUNT_INPUT');
  if(!/^v\d{1,2}\.0$/.test(version))throw fail('INVALID_API_VERSION');
  const get=async url=>{
    let response;try{response=await fetchImpl(url,{method:'GET',headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(15000)});}catch{throw fail('PROVIDER_UNAVAILABLE');}
    if(!response.ok){
      let detail;try{detail=await response.json();}catch{}
      const e=detail?.error,reason=e?.errors?.[0]?.reason;
      const code=e?.code===190||response.status===401?'TOKEN_EXPIRED':
        response.status===429||['quotaExceeded','rateLimitExceeded','dailyLimitExceeded','userRateLimitExceeded'].includes(reason)||[4,17,32,613].includes(e?.code)?'API_QUOTA_OR_RATE_LIMIT':
        response.status===403||[10,200].includes(e?.code)?'PERMISSIONS_MISSING':'PROVIDER_REQUEST_FAILED';
      throw fail(code);
    }
    try{return await response.json();}catch{throw fail('PROVIDER_RESPONSE_INVALID');}
  };
  const accounts=[];
  const profiles=[];
  const nowIso=new Date().toISOString();
  if(platform==='youtube'){
    const part=includeProfile?'id%2Csnippet%2Cstatistics':'id%2Csnippet';
    const d=await get('https://www.googleapis.com/youtube/v3/channels?part='+part+'&mine=true&maxResults=50');
    for(const a of d.items??[])if(a.id&&a.snippet?.title){
      accounts.push({id:String(a.id),name:String(a.snippet.title)});
      if(includeProfile){
        const st=a.statistics??{};
        const thumb=a.snippet?.thumbnails?.high?.url??a.snippet?.thumbnails?.medium?.url??a.snippet?.thumbnails?.default?.url??null;
        profiles.push({
          platform:'youtube',
          id:String(a.id),
          name:String(a.snippet.title),
          username:optHandle(a.snippet.customUrl),
          avatarUrl:optUrl(thumb),
          followers:st.hiddenSubscriberCount===true?null:optNum(st.subscriberCount),
          posts:optNum(st.videoCount),
          views:optNum(st.viewCount),
          updatedAt:nowIso
        });
      }
    }
  }else{
    let d;
    if(includeProfile){
      const richFields='id%2Cname%2Cusername%2Cpicture.type(large)%7Burl%7D%2Cfollowers_count%2Cfan_count%2Cinstagram_business_account%7Bid%2Cusername%2Cname%2Cprofile_picture_url%2Cfollowers_count%2Cmedia_count%7D';
      try{d=await get('https://graph.facebook.com/'+version+'/me/accounts?fields='+richFields+'&limit=100');}
      catch(e){
        if(['API_QUOTA_OR_RATE_LIMIT','PROVIDER_UNAVAILABLE'].includes(e.code))throw e;
        // Confirm rich-field errors via minimal identity lookup before invalidating the credential.
        const fields=platform==='facebook'?'id%2Cname':'id%2Cname%2Cinstagram_business_account%7Bid%2Cusername%7D';
        d=await get('https://graph.facebook.com/'+version+'/me/accounts?fields='+fields+'&limit=100');
      }
    }else{
      d=await get('https://graph.facebook.com/'+version+'/me/accounts?fields=id%2Cname%2Cinstagram_business_account%7Bid%2Cusername%7D&limit=100');
    }
    for(const a of d.data??[]){
      if(platform==='facebook'&&a.id&&a.name){
        accounts.push({id:String(a.id),name:String(a.name)});
        if(includeProfile){
          // Separate the Page request from the Instagram expansion; use only official fields.
          const root='https://graph.facebook.com/'+version+'/'+encodeURIComponent(String(a.id));
          const optional=async url=>{try{return await get(url);}catch{return null;}};
          const profile=await optional(root+'?fields=id,name,followers_count,picture.type(large)%7Burl%7D');
          const verifiedProfile=String(profile?.id??'')===String(a.id)?profile:null;
          const published=await optional(root+'/published_posts?fields=id&limit=1&summary=total_count');
          profiles.push({
            platform:'facebook',
            id:String(a.id),
            name:String(a.name),
            username:optHandle(a.username),
            avatarUrl:optUrl(verifiedProfile?.picture?.data?.url)??optUrl(a.picture?.data?.url),
            followers:optNum(verifiedProfile?.followers_count)??optNum(a.followers_count),
            posts:optNum(published?.summary?.total_count),
            views:null,
            updatedAt:nowIso
          });
        }
      }
      if(platform==='instagram'&&a.instagram_business_account?.id){
        const ig=a.instagram_business_account;
        accounts.push({id:String(ig.id),name:String(ig.username??a.name)});
        if(includeProfile){
          profiles.push({
            platform:'instagram',
            id:String(ig.id),
            name:String(ig.name??ig.username??a.name),
            username:optHandle(ig.username),
            avatarUrl:optUrl(ig.profile_picture_url),
            followers:optNum(ig.followers_count),
            posts:optNum(ig.media_count),
            views:null,
            updatedAt:nowIso
          });
        }
      }
    }
  }
  return {platform,accounts,...(includeProfile?{profiles}:{}),verified:accounts.length>0,verifiedAt:nowIso,scope:'read_only',publicationEnabled:false};
}
