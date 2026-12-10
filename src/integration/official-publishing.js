import { createHmac, createHash } from 'node:crypto';
import { uploadYoutubeCaptions } from './youtube-captions.js';

const fail = (code, status = 409) => Object.assign(new Error(code), { code, status });
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/i.test(value);
const utcSql = value => value instanceof Date ? value.toISOString() :
  /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d/.test(String(value)) ? `${String(value).replace(' ','T')}Z` : value;
const VIDEO_STATES = ['approved','transfer_uncertain'];
const MAX_ROWS = 50;

export function createOfficialPublishing({ store, brandManager, youtube, vault, fetchImpl = globalThis.fetch,
  idempotencySecret, now = Date.now } = {}) {
  if (!store?.approveBatch || !brandManager?.getBrand || !youtube?.credential || !vault?.get ||
      typeof idempotencySecret !== 'string' || idempotencySecret.length < 32)
    throw fail('PUBLISHER_CONFIGURATION_INVALID');
  const progress = new Map(); // counters only, never media bytes or source text
  const activeTransfers = new Set();
  const verification = new Map(); // used only by injected test stores lacking durable proof methods
  const markVerified = async (brandId,id,value) => { if (store.markTransferVerified) await store.markTransferVerified(brandId,id,value); else verification.set(id,value); };
  const hasProof = row => (row.verified_transfer_digest ?? verification.get(row.id)) === row.content_digest;
  async function assertProof(brandId,row) {
    if (hasProof(row)) return;
    await store.change({brandId,id:row.id,from:['transfer_uncertain'],to:'action_required',errorCode:'TRANSFER_INTEGRITY_UNVERIFIED'},new Date(now()));
    throw fail('TRANSFER_INTEGRITY_UNVERIFIED',409);
  }

  function destination(brandId, platform, accountId, storageChannelId) {
    const brand = brandManager.getBrand(brandId);
    if (!brand || !brandId.startsWith('brand-')) throw fail('BRAND_NOT_FOUND', 404);
    const matches = brand.accounts.filter(a => a.platform === platform && a.remoteId === accountId &&
      a.storageChannelId === storageChannelId);
    if (matches.length !== 1 || matches[0].power !== 'ON') throw fail('DESTINATION_NOT_AUTHORIZED', 403);
    if (brandManager.resolveBrandAccount) {
      const selected = brandManager.resolveBrandAccount(brandId, platform);
      if (selected.status !== 'resolved' || selected.account.remoteId !== accountId || selected.account.storageChannelId !== storageChannelId) throw fail('DESTINATION_SELECTION_CHANGED', 409);
      return { ...matches[0], credentialRef: selected.account.credentialRef ?? `social:${storageChannelId}:${platform}` };
    }
    const other = brandManager.listBrands().brands.some(b => b.id !== brandId &&
      b.accounts.some(a => a.platform === platform && a.remoteId === accountId));
    if (other) throw fail('DESTINATION_AMBIGUOUS', 409);
    return { ...matches[0], credentialRef: matches[0].credentialRef ?? `social:${storageChannelId}:${platform}` };
  }

  function bindGrant(account, storageChannelId) {
    const ref = account.credentialRef ?? `social:${storageChannelId}:youtube`;
    const row = vault.get(ref);
    if (!row?.oauth?.refreshToken || !row.accounts?.some(a=>a.id===account.remoteId)) throw fail('DESTINATION_AUTHORIZATION_MISSING',403);
    return createHmac('sha256',idempotencySecret).update(JSON.stringify(['grant-v1',ref,row.oauth.clientId,row.oauth.refreshToken])).digest('hex');
  }

  async function validateRow(brandId, row) {
    if (!row || row.network !== 'youtube' || !['video','short'].includes(row.format) ||
        !digest(row.contentDigest) || !Number.isSafeInteger(row.mediaBytes) || row.mediaBytes < 1 ||
        row.mimeType !== 'video/mp4' || !/^[A-Za-z0-9_-]{1,255}$/.test(row.accountId ?? '') ||
        !/^[A-Za-z0-9_-]{1,80}$/.test(row.storageChannelId ?? '') ||
        row.publishVisibility !== 'public' || typeof row.audienceMadeForKids !== 'boolean' ||
        typeof row.containsSyntheticMedia !== 'boolean' || typeof row.title !== 'string' || !row.title.trim() ||
        row.title.length > 100 || /[<>]/.test(row.title) || typeof row.description !== 'string' ||
        !row.description.trim() || Buffer.byteLength(row.description,'utf8') > 5000 || /[<>]/.test(row.description))
      throw fail('PUBLISH_PAYLOAD_INVALID', 400);
    const at = new Date(row.scheduledFor).getTime();
    if (!Number.isFinite(at) || at <= now() + 15 * 60_000 || at > now() + 180 * 86400_000)
      throw fail('SCHEDULE_OUT_OF_RANGE', 400);
    const selected = destination(brandId,'youtube',row.accountId,row.storageChannelId);
    const musicOnly = Boolean(row.musicOnly);
    // YT-01 owner requirement: BOTH ES and EN SRT subtitles are mandatory on narrated YouTube Shorts/videos; music-only pieces are exempt.
    await youtube.credential({ storageChannelId: row.storageChannelId, credentialRef: selected.credentialRef, accountId: row.accountId, captions: !musicOnly });
    // One approved original per official account. Date, brand aliases and format cannot create another upload.
    const immutable = ['mr-publication-v2',row.network,row.accountId,row.contentDigest.toLowerCase()];
    const idempotencyKey = createHmac('sha256',idempotencySecret).update(JSON.stringify(immutable)).digest('hex');
    const grantRef = brandManager.resolveBrandAccount ? bindGrant(selected, row.storageChannelId) : null;
    return { brandId, platform: 'youtube', format: row.format, accountId: row.accountId, grantRef,
      storageChannelId: row.storageChannelId, contentDigest: row.contentDigest.toLowerCase(),
      mediaBytes: row.mediaBytes, mimeType: row.mimeType, publishVisibility:'public',
      audienceMadeForKids:row.audienceMadeForKids,containsSyntheticMedia:row.containsSyntheticMedia,
      hasPaidProductPlacement: typeof row.hasPaidProductPlacement === 'boolean' ? row.hasPaidProductPlacement : null,
      musicOnly,
      tags: Array.isArray(row.tags) ? row.tags : (Array.isArray(row.seoTags) ? row.seoTags : null),
      defaultLanguage: row.defaultLanguage ?? null,
      defaultAudioLanguage: row.defaultAudioLanguage ?? null,
      categoryId: row.categoryId ?? null,
      playlistId: row.playlistId ?? null,
      title: row.title.trim(),
      description: row.description, scheduledFor: new Date(at).toISOString(), idempotencyKey };
  }

  async function approve({ brandId, rows, approved }) {
    if (approved !== true || !Array.isArray(rows) || !rows.length || rows.length > MAX_ROWS)
      throw fail('APPROVAL_REQUIRED', 400);
    // Validate the entire batch before any durable approval. Unsupported destinations fail closed.
    const validated = [];
    const seen = new Set();
    for (const row of rows) {
      const item = await validateRow(brandId,row);
      if (seen.has(item.idempotencyKey)) throw fail('DUPLICATE_BATCH_MEDIA',409);
      seen.add(item.idempotencyKey); validated.push(item);
    }
    return store.approveBatch(validated,new Date(now()));
  }

  async function item(brandId,id) {
    const row = await store.get(brandId,id);
    if (!row) throw fail('PUBLICATION_NOT_FOUND', 404);
    const selected = destination(brandId,row.platform,row.remote_account_id,row.storage_channel_id);
    if (brandManager.resolveBrandAccount && (!row.grant_ref || row.grant_ref !== bindGrant(selected,row.storage_channel_id))) throw fail('DESTINATION_AUTHORIZATION_CHANGED',409);
    return { ...row, _credentialRef: selected.credentialRef };
  }

  async function transfer(args) {
    if (activeTransfers.has(args.id)) throw fail('TRANSFER_IN_PROGRESS',409);
    activeTransfers.add(args.id);
    try { return await transferOnce(args); } finally { activeTransfers.delete(args.id); }
  }
  async function transferOnce({ brandId,id,stream,contentLength,offset=0 }) {
    const row = await item(brandId,id);
    if (!VIDEO_STATES.includes(row.state)) throw fail('TRANSFER_STATE_CONFLICT');
    const sessionKey = row.id;
    // A partial upload cannot prove the remote prefix without a durable chunk manifest. Do not risk publishing different bytes.
    if (offset !== 0) throw fail('TRANSFER_PARTIAL_REVIEW_REQUIRED',409);
    const expected = Number(row.media_bytes)-offset;
    if (!Number.isSafeInteger(offset) || offset < 0 || offset >= Number(row.media_bytes) ||
        contentLength !== expected) throw fail('TRANSFER_LENGTH_MISMATCH', 400);
    await youtube.credential({ storageChannelId: row.storage_channel_id, credentialRef: row._credentialRef, accountId: row.remote_account_id, captions: false });
    if(progress.size>100)for(const [key,value] of progress)if(now()-value.updatedAt>600000)progress.delete(key);
    progress.set(id,{brandId,bytesForwarded:offset,total:Number(row.media_bytes),
      stage:'transfer_started',updatedAt:now()});
    if (row.state === 'approved') {
      await store.change({ brandId,id,from:['approved'],to:'transfer_uncertain',nextCheckAt:new Date(now()+60000) },new Date(now()));
      try { await youtube.begin({ storageChannelId: row.storage_channel_id, credentialRef: row._credentialRef, accountId: row.remote_account_id,
        title: row.title, description: row.description, byteCount: Number(row.media_bytes), mimeType: row.mime_type,
        audienceMadeForKids:Boolean(row.audience_made_for_kids),containsSyntheticMedia:Boolean(row.contains_synthetic_media),
        ...(typeof row.has_paid_product_placement === 'boolean' ? { hasPaidProductPlacement: row.has_paid_product_placement } : {}),
        ...(Array.isArray(row.tags) ? { tags: row.tags } : {}),
        ...(row.default_language ? { defaultLanguage: row.default_language } : {}),
        ...(row.default_audio_language ? { defaultAudioLanguage: row.default_audio_language } : {}),
        ...(row.category_id ? { categoryId: row.category_id } : {}),
        sessionKey }); }
      catch (error) {
        await store.change({ brandId,id,from:['transfer_uncertain'],to:'action_required',errorCode:error.code??'UPLOAD_INIT_UNCERTAIN' },new Date(now()));
        throw error;
      }
    } else {
      const status = await youtube.status({ storageChannelId: row.storage_channel_id, credentialRef: row._credentialRef, accountId: row.remote_account_id, sessionKey });
      if (status.status === 'transferred') {
        await assertProof(brandId,row);
        await store.change({ brandId,id,from:['transfer_uncertain'],to:'transferred',remoteId:status.remoteId,
          remoteStatus:'transferred',evidenceSource:'official_api' },new Date(now()));
        return { state:'transferred',remoteId:status.remoteId };
      }
      if (status.offset !== offset) throw fail('TRANSFER_OFFSET_MISMATCH', 409);
    }
    let observed=0, digestVerified=false, integrityError=null;
    await markVerified(brandId,id,null);
    try {
      const hash=createHash('sha256');
      async function* bounded(){for await(const chunk of stream){observed+=chunk.length;
        if(observed>expected)throw fail('TRANSFER_LENGTH_MISMATCH',400);
        if(offset===0)hash.update(chunk);
        progress.set(id,{brandId,bytesForwarded:offset+observed,total:Number(row.media_bytes),
          stage:'forwarding',updatedAt:now()});
        yield chunk;
      }
      if(observed!==expected) { integrityError=fail('TRANSFER_LENGTH_MISMATCH',400); throw integrityError; }
      if(hash.digest('hex')!==row.content_digest) { integrityError=fail('TRANSFER_DIGEST_MISMATCH',400); throw integrityError; }
      await markVerified(brandId,id,row.content_digest); digestVerified=true;
      }
      const result = await youtube.transfer({ storageChannelId: row.storage_channel_id, credentialRef: row._credentialRef,
        accountId: row.remote_account_id, sessionKey, stream:bounded(), offset });
      if(observed!==expected || !digestVerified){
        await store.change({brandId,id,from:['transfer_uncertain'],to:'action_required',
          errorCode:'TRANSFER_DIGEST_MISMATCH'},new Date(now()));
        throw fail('TRANSFER_DIGEST_MISMATCH',400);
      }
      if (result.status !== 'transferred') return { state:'transfer_uncertain',resumeRequired:true };
      await store.change({ brandId,id,from:['transfer_uncertain'],to:'transferred',remoteId:result.remoteId,
        remoteStatus:'transferred',evidenceSource:'official_api' },new Date(now()));
      progress.set(id,{brandId,bytesForwarded:Number(row.media_bytes),total:Number(row.media_bytes),
        stage:'transferred',updatedAt:now()});
      return { state:'transferred',remoteId:result.remoteId };
    } catch (error) {
      if (integrityError) {
        await store.change({brandId,id,from:['transfer_uncertain'],to:'action_required',errorCode:integrityError.code},new Date(now()));
        throw integrityError;
      }
      progress.set(id,{brandId,bytesForwarded:offset+observed,total:Number(row.media_bytes),
        stage:'uncertain',updatedAt:now()});
      // A failed connection can still have been accepted remotely. Keep the same session and reconcile.
      if (!['UPLOAD_UNCERTAIN','UPLOAD_RESPONSE_UNCERTAIN','PROVIDER_UNAVAILABLE','TRANSFER_DIGEST_MISMATCH'].includes(error.code))
        await store.change({ brandId,id,from:['transfer_uncertain'],to:'action_required',errorCode:error.code??'UPLOAD_FAILED' },new Date(now()));
      throw error;
    }
  }

  async function reconcileTransfer(brandId,id) {
    if (activeTransfers.has(id)) throw fail('TRANSFER_IN_PROGRESS',409);
    const row = await item(brandId,id);
    if (row.state !== 'transfer_uncertain') throw fail('RECONCILIATION_STATE_CONFLICT');
    const result = await youtube.status({ storageChannelId:row.storage_channel_id, credentialRef:row._credentialRef, accountId:row.remote_account_id, sessionKey:id });
    if (result.status === 'transferred') {
      await assertProof(brandId,row);
      await store.change({brandId,id,from:['transfer_uncertain'],to:'transferred',remoteId:result.remoteId,
        remoteStatus:'transferred',evidenceSource:'official_api'},new Date(now()));
      return {state:'transferred',remoteId:result.remoteId};
    }
    return {state:'transfer_uncertain',resumeOffset:result.offset};
  }

  async function captionsAndSchedule({ brandId,id,tracks = null,confirmed, musicOnly = false }) {
    const row = await item(brandId,id);
    if (row.state !== 'transferred' || confirmed !== true) throw fail('CAPTION_STATE_CONFLICT');
    const exemptMusicOnly = Boolean(musicOnly || row.music_only);
    if (exemptMusicOnly && (!tracks?.es || !tracks?.en)) {
      await store.change({brandId,id,from:['transferred'],to:'captions_verified',captionEsId:'exempt_music_only',
        captionEnId:'exempt_music_only',evidenceSource:'official_api',remoteStatus:'captions_verified'},new Date(now()));
      return schedule(brandId,id);
    }
    if (!tracks?.es || !tracks?.en) throw fail('YOUTUBE_SRT_ES_EN_REQUIRED', 400);
    const token = await youtube.credential({storageChannelId:row.storage_channel_id,credentialRef:row._credentialRef,accountId:row.remote_account_id,captions:true});
    // This existing adapter only retains the two SRT buffers in bounded memory for this request.
    const result = await uploadYoutubeCaptions({token,videoId:row.remote_id,channelId:row.remote_account_id,
      tracks,confirmed:true},fetchImpl);
    const usable=r=>r?.id && (r.status==='verified_remote' || (r.status==='existing' && r.trackStatus==='serving'));
    const es=result.results.find(r=>r.language==='es' && usable(r));
    const en=result.results.find(r=>r.language==='en' && usable(r));
    if (!es?.id || !en?.id) throw fail('CAPTIONS_NOT_VERIFIED');
    await store.change({brandId,id,from:['transferred'],to:'captions_verified',captionEsId:es.id,
      captionEnId:en.id,evidenceSource:'official_api',remoteStatus:'captions_verified'},new Date(now()));
    return schedule(brandId,id);
  }

  async function schedule(brandId,id) {
    const row = await item(brandId,id);
    if (row.state !== 'captions_verified') throw fail('SCHEDULE_STATE_CONFLICT');
    // Save the uncertain intent before the remote mutation. A timeout never triggers another PUT.
    await store.change({brandId,id,from:['captions_verified'],to:'schedule_uncertain',nextCheckAt:new Date(now()+60000)},new Date(now()));
    try {
      const evidence = await youtube.schedule({storageChannelId:row.storage_channel_id,credentialRef:row._credentialRef,accountId:row.remote_account_id,
        remoteId:row.remote_id,title:row.title,description:row.description,scheduledFor:utcSql(row.scheduled_for),
        audienceMadeForKids:Boolean(row.audience_made_for_kids),containsSyntheticMedia:Boolean(row.contains_synthetic_media)});
      await store.change({brandId,id,from:['schedule_uncertain'],to:'remote_scheduled',remoteId:evidence.remoteId,
        remoteStatus:evidence.remoteStatus,evidenceSource:evidence.source,nextCheckAt:new Date(utcSql(row.scheduled_for))},new Date(now()));
      return {state:'remote_scheduled',remoteId:evidence.remoteId,scheduledFor:evidence.scheduledFor};
    } catch (error) {
      if (!['SCHEDULE_UNCERTAIN','REMOTE_STATUS_UNCERTAIN','PROVIDER_UNAVAILABLE'].includes(error.code))
        await store.change({brandId,id,from:['schedule_uncertain'],to:'action_required',errorCode:error.code??'SCHEDULE_FAILED'},new Date(now()));
      throw error;
    }
  }

  async function reconcileRemote(brandId,id,leaseToken=null) {
    const row = await item(brandId,id);
    if (!['schedule_uncertain','remote_scheduled'].includes(row.state) || !row.remote_id) throw fail('RECONCILIATION_STATE_CONFLICT');
    const evidence = await youtube.observe({storageChannelId:row.storage_channel_id,credentialRef:row._credentialRef,accountId:row.remote_account_id,remoteId:row.remote_id});
    if (evidence.remoteStatus === 'published') {
      await store.change({brandId,id,from:[row.state],to:'published_confirmed',remoteId:evidence.remoteId,
        remoteStatus:'published',evidenceSource:'official_api',leaseToken},new Date(now()));
      return {state:'published_confirmed',remoteId:evidence.remoteId};
    }
    if (evidence.remoteStatus === 'scheduled') {
      await store.change({brandId,id,from:[row.state],to:'remote_scheduled',remoteId:evidence.remoteId,
        remoteStatus:'scheduled',evidenceSource:'official_api',leaseToken,
        nextCheckAt:new Date(Math.max(now()+300000,new Date(utcSql(row.scheduled_for)).getTime()+300000))},new Date(now()));
      return {state:'remote_scheduled',remoteId:evidence.remoteId};
    }
    await store.change({brandId,id,from:[row.state],to:'action_required',remoteId:evidence.remoteId,
      remoteStatus:evidence.remoteStatus,evidenceSource:'official_api',errorCode:'REMOTE_NOT_SCHEDULED',leaseToken},new Date(now()));
    return {state:'action_required',remoteId:evidence.remoteId,reviewRequired:true};
  }

  async function tick() {
    const claimed = await store.claimDue(new Date(now()));
    if (!claimed) return null;
    try {
      if (claimed.state === 'transfer_uncertain') {
        const result = await reconcileTransfer(claimed.brand_id,claimed.id);
        if (result.state === 'transfer_uncertain') await store.deferClaim(claimed.id,claimed.lease_token,
          new Date(now()+300000),'TRANSFER_RESELECTION_REQUIRED',new Date(now()));
        return result;
      }
      return await reconcileRemote(claimed.brand_id,claimed.id,claimed.lease_token);
    } catch (error) {
      await store.deferClaim(claimed.id,claimed.lease_token,new Date(now()+300000),
        /^[A-Z0-9_]{1,64}$/.test(error.code??'')?error.code:'RECONCILIATION_FAILED',new Date(now()));
      return {state:'reconciliation_pending',code:error.code??'RECONCILIATION_FAILED'};
    }
  }

  return {approve,transfer,reconcileTransfer,captionsAndSchedule,schedule,reconcileRemote,tick,
    progress:(brandId,id)=>{const value=progress.get(id);return value?.brandId===brandId&&now()-value.updatedAt<=600000?
      {bytesForwarded:value.bytesForwarded,total:value.total,stage:value.stage}:null;},
    list:brandId=>store.list(brandId),get:item};
}
