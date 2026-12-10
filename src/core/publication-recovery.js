// Production recovery policy. All inputs must come from trusted server-side adapters.
// Pure metadata decisions: no upload, publishing, email or media storage is performed here.
const H=3600000, MIN=60000;
const permanent=new Set(['copyright','policy_rejection','invalid_media','permission_denied','authorization_revoked','account_restricted','unsupported_format','quota_permanent']);
const transient=new Set(['network_error','timeout','rate_limited','server_error','processing_delayed']);
const due=(t)=>new Date(t).toISOString();
const alert=(reason)=>({action:'notify_owner',reason,retainMedia:false});
export function decidePublicationRecovery({publication,observation=null,now=new Date(),attempts=0,approved=false,consent=false,paused=false,sourceAvailable=false,temporaryRetentionAuthorized=false,adapterVerified=false}={}){
  const t=new Date(now).getTime(),target=new Date(publication?.scheduledFor??NaN).getTime();
  if(!Number.isFinite(t)||!Number.isFinite(target)||!publication?.id||!publication.accountId||!publication.channelId||!publication.platform)throw Error('INVALID_RECOVERY_CONTEXT');
  const deadline=target+24*H;
  const fresh=observation?.source==='official_api'&&observation.accountId===publication.accountId&&observation.platform===publication.platform&&observation.publicationId===publication.id&&(!publication.remoteId||observation.trackingId===publication.remoteId)&&Number.isFinite(new Date(observation.observedAt).getTime())&&new Date(observation.observedAt).getTime()<=t+MIN&&new Date(observation.observedAt).getTime()>=t-5*MIN;
  if(publication.state==='published_confirmed')return {action:'done',retainMedia:false};
  if(!adapterVerified)return {action:'blocked',reason:'ADAPTER_NOT_VERIFIED',retainMedia:false};
  if(fresh&&observation.status==='published'&&typeof observation.publishedId==='string'&&observation.publishedId.trim()&&observation.visibility==='public')return {action:'confirm_published',publishedId:observation.publishedId,observedAt:observation.observedAt,retainMedia:false};
  if(paused)return {action:'paused',retainMedia:false};
  if(!approved||!consent)return alert('APPROVAL_OR_CONSENT_REQUIRED');
  if(fresh&&permanent.has(observation.reason))return alert(observation.reason);
  if(t>=deadline)return alert('UNCONFIRMED_AFTER_24H');
  const wait=(reason,minutes=5)=>({action:'reconcile',reason,nextCheckAt:due(Math.min(deadline,t+minutes*MIN)),retainMedia:false});
  if(!fresh)return wait('OFFICIAL_STATUS_REQUIRED');
  if(observation.status==='published')return wait('PUBLIC_VISIBILITY_NOT_CONFIRMED');
  if(t<target)return {action:'reconcile',reason:'WAIT_SCHEDULE',nextCheckAt:due(Math.min(target,t+15*MIN)),retainMedia:false};
  if(['processing','scheduled','pending'].includes(observation.status))return wait('REMOTE_'+observation.status.toUpperCase());
  if(observation.status==='absent'&&observation.safeToRetry===true&&transient.has(observation.reason)){
    if(!sourceAvailable)return alert('ORIGINAL_REQUIRED');
    if(!Number.isInteger(attempts)||attempts<0)throw Error('INVALID_ATTEMPTS');
    const delay=Math.min(60,2**Math.min(attempts,6));
    const next=Math.max(t+delay*MIN,Number.isFinite(new Date(observation.retryAfter).getTime())?new Date(observation.retryAfter).getTime():0);
    if(next>=deadline)return alert('RETRY_WINDOW_EXHAUSTED');
    return {action:'retry_authorized',reason:observation.reason,nextCheckAt:due(next),retainMedia:temporaryRetentionAuthorized===true,retentionExpiresAt:temporaryRetentionAuthorized===true?due(Math.min(deadline,t+24*H)):null};
  }
  if(observation.status==='failed'&&!transient.has(observation.reason))return alert('REMOTE_FAILURE_REQUIRES_REVIEW');
  return wait('RECONCILE_BEFORE_RETRY');
}
