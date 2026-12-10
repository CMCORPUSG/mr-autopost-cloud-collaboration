// Local editorial workspace profiles, never an authorization to publish.
const fail=code=>Object.assign(new Error(code),{code,status:400});
const social=new Set(['facebook','instagram','youtube','tiktok']);
export function createChannelProfiles({vault,allowedChannels,getAllowedChannels=null,overview}){
 const read=()=>vault?.get('channel:profiles:v1')??{};
 const clean=(value,max)=>{if(typeof value!=='string')throw fail('INVALID_CHANNEL_PROFILE');const s=value.trim();if(!s||s.length>max||/[\x00-\x1f\x7f]/.test(s))throw fail('INVALID_CHANNEL_PROFILE');return s;};
 return function handle(body={}){
  if(!vault)throw fail('CHANNEL_VAULT_REQUIRED');
  const channels=typeof getAllowedChannels==='function'?getAllowedChannels():allowedChannels;
  let profiles=read();
  if(body.action==='save'){
   if(!channels.includes(body.channelId))throw fail('INVALID_CHANNEL_PROFILE');
   const name=clean(body.name,100),topic=clean(body.topic,200);
   profiles={...profiles,[body.channelId]:{name,topic}};
   vault.set('channel:profiles:v1',profiles);
  }else if(body.action!=='status')throw fail('INVALID_CHANNEL_PROFILE');
  return {profiles:channels.map(id=>({id,profile:profiles[id]??null,connections:(overview(id).connections??[]).filter(c=>social.has(c.provider)&&c.accounts?.length).map(c=>({provider:c.provider,state:c.state,read:c.capabilities?.read??'unknown',saved:c.saved===true,lastSuccessAt:c.lastSuccessAt??null,accounts:c.accounts.map(a=>({id:a.id,name:a.name}))}))})),publicationMode:'simulation'};
 };
}
