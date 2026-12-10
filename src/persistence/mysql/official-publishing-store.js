import { randomUUID } from 'node:crypto';

const fail = (code, status = 409) => Object.assign(new Error(code), { code, status });
const sqlTime = value => new Date(value).toISOString().slice(0, 23).replace('T', ' ');
const date = value => value instanceof Date ? value : new Date(`${String(value).replace(' ', 'T')}Z`);

export class OfficialPublishingStore {
  constructor(pool) {
    if (!pool?.getConnection || !pool?.execute) throw fail('MYSQL_REQUIRED');
    this.pool = pool;
  }

  async approveBatch(rows, now = new Date()) {
    if (!Array.isArray(rows) || !rows.length || rows.length > 100) throw fail('INVALID_BATCH', 400);
    const connection = await this.pool.getConnection();
    const batchId = randomUUID();
    try {
      await connection.beginTransaction();
      const result = [];
      for (const row of rows) {
        const id = randomUUID();
        await connection.execute(`INSERT INTO official_publications
          (id,batch_id,brand_id,storage_channel_id,platform,format,remote_account_id,idempotency_key,
           grant_ref,content_digest,media_bytes,mime_type,publish_visibility,audience_made_for_kids,contains_synthetic_media,
           title,description,scheduled_for,state,created_at,updated_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'approved',?,?)
          ON DUPLICATE KEY UPDATE id=id`, [id,batchId,row.brandId,row.storageChannelId,row.platform,row.format,
          row.accountId,row.idempotencyKey,row.grantRef??null,row.contentDigest,row.mediaBytes,row.mimeType,row.publishVisibility,
          row.audienceMadeForKids,row.containsSyntheticMedia,row.title,row.description,
          sqlTime(row.scheduledFor),sqlTime(now),sqlTime(now)]);
        const [stored] = await connection.execute('SELECT * FROM official_publications WHERE idempotency_key=? FOR UPDATE', [row.idempotencyKey]);
        if (stored.length !== 1 || stored[0].brand_id !== row.brandId ||
            stored[0].storage_channel_id !== row.storageChannelId || stored[0].platform !== row.platform ||
            stored[0].format !== row.format || stored[0].remote_account_id !== row.accountId ||
            (stored[0].grant_ref??null) !== (row.grantRef??null) ||
            stored[0].content_digest !== row.contentDigest || Number(stored[0].media_bytes) !== row.mediaBytes ||
            stored[0].mime_type !== row.mimeType || stored[0].publish_visibility !== row.publishVisibility ||
            Boolean(stored[0].audience_made_for_kids) !== row.audienceMadeForKids ||
            Boolean(stored[0].contains_synthetic_media) !== row.containsSyntheticMedia ||
            stored[0].title !== row.title ||
            stored[0].description !== row.description || date(stored[0].scheduled_for).getTime() !== new Date(row.scheduledFor).getTime())
          throw fail('IDEMPOTENCY_CONFLICT');
        const created=stored[0].id===id;
        if (created) await connection.execute(`INSERT INTO official_publication_events
          (publication_id,previous_state,next_state,evidence_source,observed_at)
          VALUES (?,'none','approved','owner_approval',?)`, [id,sqlTime(now)]);
        result.push({ id: stored[0].id, state: stored[0].state, created });
      }
      await connection.commit();
      return { batchId, publications: result };
    } catch (error) { await connection.rollback(); throw error; }
    finally { connection.release(); }
  }

  async markTransferVerified(brandId,id,digest) {
    if (digest !== null && !/^[a-f0-9]{64}$/.test(digest)) throw fail('INVALID_TRANSFER_DIGEST',400);
    const [result]=await this.pool.execute(`UPDATE official_publications SET verified_transfer_digest=?
      WHERE brand_id=? AND id=? AND state='transfer_uncertain' AND (? IS NULL OR content_digest=?)`,[digest,brandId,id,digest,digest]);
    if(result.affectedRows!==1)throw fail('STATE_CONFLICT');
  }

  async get(brandId, id) {
    const [rows] = await this.pool.execute('SELECT * FROM official_publications WHERE brand_id=? AND id=?', [brandId,id]);
    return rows[0] ?? null;
  }

  async list(brandId) {
    const [rows] = await this.pool.execute(`SELECT id,batch_id,brand_id,platform,format,remote_account_id,
      content_digest,media_bytes,scheduled_for,state,remote_id,last_error_code,created_at,updated_at
      FROM official_publications WHERE brand_id=? ORDER BY created_at DESC LIMIT 200`, [brandId]);
    return rows;
  }

  async change({ brandId, id, from, to, remoteId = null, captionEsId = null, captionEnId = null,
    errorCode = null, evidenceSource = 'local', remoteStatus = null, nextCheckAt = null, leaseToken = null }, now = new Date()) {
    if (!Array.isArray(from) || !from.length || !/^[a-z_]{2,40}$/.test(to) ||
        (errorCode && !/^[A-Z0-9_]{1,64}$/.test(errorCode))) throw fail('INVALID_STATE_CHANGE', 400);
    const connection = await this.pool.getConnection();
    try {
      await connection.beginTransaction();
      const [rows] = await connection.execute('SELECT * FROM official_publications WHERE brand_id=? AND id=? FOR UPDATE', [brandId,id]);
      const current = rows[0];
      if (!current || !from.includes(current.state) || (leaseToken && current.lease_token !== leaseToken)) throw fail('STATE_CONFLICT');
      if (remoteId && current.remote_id && current.remote_id !== remoteId) throw fail('REMOTE_ID_MISMATCH');
      if (['transferred','remote_scheduled','published_confirmed'].includes(to) &&
          (evidenceSource !== 'official_api' || !remoteId || !remoteStatus)) throw fail('OFFICIAL_EVIDENCE_REQUIRED');
      const [update] = await connection.execute(`UPDATE official_publications SET state=?, remote_id=COALESCE(?,remote_id),
        caption_es_id=COALESCE(?,caption_es_id),caption_en_id=COALESCE(?,caption_en_id),
        last_error_code=?,next_check_at=?,lease_token=NULL,lease_expires_at=NULL,updated_at=? WHERE brand_id=? AND id=?`,
      [to,remoteId,captionEsId,captionEnId,errorCode,nextCheckAt?sqlTime(nextCheckAt):null,sqlTime(now),brandId,id]);
      if (update.affectedRows !== 1) throw fail('STATE_CONFLICT');
      await connection.execute(`INSERT INTO official_publication_events
        (publication_id,previous_state,next_state,evidence_source,remote_status,remote_id,error_code,observed_at)
        VALUES (?,?,?,?,?,?,?,?)`, [id,current.state,to,evidenceSource,remoteStatus,remoteId,errorCode,sqlTime(now)]);
      await connection.commit();
      return { ...current, state: to, remote_id: remoteId ?? current.remote_id };
    } catch (error) { await connection.rollback(); throw error; }
    finally { connection.release(); }
  }

  async claimDue(now = new Date(), leaseSeconds = 90) {
    if (leaseSeconds < 1 || leaseSeconds > 300) throw fail('INVALID_LEASE');
    const token = randomUUID();
    const [updated] = await this.pool.execute(`UPDATE official_publications
      SET lease_token=?,lease_expires_at=? WHERE state IN ('remote_scheduled','schedule_uncertain','transfer_uncertain')
      AND next_check_at<=? AND (lease_token IS NULL OR lease_expires_at<=?)
      ORDER BY next_check_at,id LIMIT 1`, [token,sqlTime(new Date(now.getTime()+leaseSeconds*1000)),sqlTime(now),sqlTime(now)]);
    if (updated.affectedRows !== 1) return null;
    const [rows] = await this.pool.execute('SELECT * FROM official_publications WHERE lease_token=?', [token]);
    return rows[0] ?? null;
  }

  async deferClaim(id, token, nextCheckAt, errorCode = null, now = new Date()) {
    const [result] = await this.pool.execute(`UPDATE official_publications
      SET lease_token=NULL,lease_expires_at=NULL,next_check_at=?,last_error_code=?,updated_at=?
      WHERE id=? AND lease_token=?`, [sqlTime(nextCheckAt),errorCode,sqlTime(now),id,token]);
    return result.affectedRows === 1;
  }
}
