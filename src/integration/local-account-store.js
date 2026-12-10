import {refreshGoogleAccount} from './local-google-oauth.js';
import {verifyLocalAccount} from './local-account-check.js';
const fail=code=>Object.assign(new Error(code),{code,status:400});
export function createLocalAccountStore({vault=null,fetchImpl=globalThis.fetch}={}){
 const records=new Map(),busy=new Set();
 const read=key=>vault?.get(key)??records.get(key)??null;
 const save=(key,row)=>{vault?.set(key,row);records.set(key,row);};
 const remove=key=>{vault?.remove(key);records.delete(key);};
 const publicRecord=(row,saved)=>row?{platform:row.platform,accounts:row.accounts,verified:false,saved,verifiedAt:row.verifiedAt,scope:'read_only',authMode:row.oauth?'oauth':'token',publicationEnabled:false}:null;
 return async function handle(body={},allowedChannels=[]){
  const {action='connect',channelId,platform,token,version='v27.0',remember=false}=body;
  if(!allowedChannels.includes(channelId)||!['facebook','instagram','youtube'].includes(platform))throw fail('INVALID_ACCOUNT_INPUT');
  const key='social:'+channelId+':'+platform;
  if(action==='status')return publicRecord(read(key),!!vault?.get(key));
  if(busy.has(key))throw fail('ACCOUNT_BUSY');
  if(action==='disconnect'){remove(key);return {platform,accounts:[],verified:false,saved:false,publicationEnabled:false};}
  if(!['connect','recheck'].includes(action))throw fail('INVALID_ACCOUNT_INPUT');
  const previous=read(key);
  if(action==='recheck'&&!previous)throw fail('NO_ACCOUNTS');
  busy.add(key);
  try{
   let current=previous;
   if(action==='recheck'&&current.oauth&&current.oauth.expiresAt<=Date.now()+60000){current=await refreshGoogleAccount(current,fetchImpl);save(key,current);}
   let credential=action==='recheck'?current.token:token;const apiVersion=action==='recheck'?current.version:version;
   let result;try{result=await verifyLocalAccount({platform,token:credential,version:apiVersion},fetchImpl);}catch(e){if(action!=='recheck'||!current.oauth||e.code!=='TOKEN_EXPIRED')throw e;current=await refreshGoogleAccount(current,fetchImpl);credential=current.token;save(key,current);result=await verifyLocalAccount({platform,token:credential,version:apiVersion},fetchImpl);}
   if(!result.verified){remove(key);return {...result,saved:false};}
   const persist=!!vault&&(action==='recheck'?!!vault.get(key):remember===true);
   const row={platform,token:credential,version:apiVersion,accounts:result.accounts,verifiedAt:result.verifiedAt,...(action==='recheck'&&current.oauth?{oauth:current.oauth}:{})};
   if(persist)save(key,row);else{if(vault?.get(key))vault.remove(key);records.set(key,row);}
   return {...result,saved:persist,authMode:row.oauth?'oauth':'token'};
  }catch(e){if(['TOKEN_EXPIRED','PERMISSIONS_MISSING','OAUTH_REAUTH_REQUIRED'].includes(e.code))remove(key);throw e;}
  finally{busy.delete(key);}
 };
}
