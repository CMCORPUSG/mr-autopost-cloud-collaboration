import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID, createHash } from 'node:crypto';
import { OfficialPublishingStore } from '../src/persistence/mysql/official-publishing-store.js';

if (!process.env.MYSQL_TEST_URL) {
  test('official publishing MySQL integration requires MYSQL_TEST_URL', {skip:true},()=>{});
} else {
  test('MySQL: migration, concurrent approval, idempotency, brand isolation and lease recovery',async()=>{
    const mysql=await import('mysql2/promise');
    const config={uri:process.env.MYSQL_TEST_URL,timezone:'Z',dateStrings:true,multipleStatements:false};
    const pool=mysql.createPool({...config,connectionLimit:12});
    const schema=await readFile(new URL('../src/persistence/mysql/003_official_publishing.sql',import.meta.url),'utf8');
    const setup=await pool.getConnection();
    try{for(const statement of schema.split(/;\s*(?:\r?\n|$)/).map(s=>s.trim()).filter(Boolean)){
      const sql=statement.replace(/^--[^\n]*\n/gm,'').trim();if(sql)await setup.query(sql);
    }}finally{setup.release();}
    const store=new OfficialPublishingStore(pool);
    const brandId='brand-test-'+randomUUID();
    const scheduledFor=new Date(Date.now()+3600000).toISOString();
    const row={brandId,storageChannelId:'demo',platform:'youtube',format:'video',accountId:'UC'+'a'.repeat(22),
      idempotencyKey:createHash('sha256').update(randomUUID()).digest('hex'),
      contentDigest:createHash('sha256').update('unit').digest('hex'),mediaBytes:4,mimeType:'video/mp4',
      publishVisibility:'public',audienceMadeForKids:false,containsSyntheticMedia:false,
      title:'Unit',description:'Approved',scheduledFor};
    try{
      const approvals=await Promise.all(Array.from({length:8},()=>store.approveBatch([row])));
      const ids=approvals.map(x=>x.publications[0].id);
      assert.equal(new Set(ids).size,1);
      assert.equal(approvals.filter(x=>x.publications[0].created).length,1);
      const id=ids[0];
      await assert.rejects(()=>store.approveBatch([{...row,idempotencyKey:createHash('sha256').update(randomUUID()).digest('hex'),scheduledFor:new Date(Date.parse(scheduledFor)+3600000).toISOString()}]),{code:'IDEMPOTENCY_CONFLICT'});
      assert.equal((await store.get('brand-other',id)),null);
      await assert.rejects(()=>store.approveBatch([{...row,title:'Changed'}]),{code:'IDEMPOTENCY_CONFLICT'});
      const changes=await Promise.allSettled(Array.from({length:5},()=>store.change({brandId,id,
        from:['approved'],to:'transfer_uncertain',nextCheckAt:new Date(Date.now()-1000)})));
      assert.equal(changes.filter(x=>x.status==='fulfilled').length,1);
      await store.markTransferVerified(brandId,id,row.contentDigest);
      assert.equal((await store.get(brandId,id)).verified_transfer_digest,row.contentDigest);
      const claims=await Promise.all(Array.from({length:8},()=>store.claimDue()));
      assert.equal(claims.filter(Boolean).length,1);
      const lease=claims.find(Boolean);
      assert.equal(lease.id,id);
      assert.equal(await store.claimDue(),null);
      assert.equal(await store.deferClaim(id,lease.lease_token,new Date(Date.now()-1000),'UPLOAD_STATUS_UNCERTAIN'),true);
      const after=await store.claimDue();assert.equal(after.id,id);
      await store.change({brandId,id,from:['transfer_uncertain'],to:'action_required',
        errorCode:'MANUAL_RESELECTION',leaseToken:after.lease_token});
      assert.equal((await store.get(brandId,id)).state,'action_required');
      const [events]=await pool.execute('SELECT next_state FROM official_publication_events WHERE publication_id=? ORDER BY id',[id]);
      assert.deepEqual(events.map(x=>x.next_state),['approved','transfer_uncertain','action_required']);
    }finally{
      const [pubs]=await pool.execute('SELECT id FROM official_publications WHERE brand_id=?',[brandId]);
      for(const p of pubs)await pool.execute('DELETE FROM official_publication_events WHERE publication_id=?',[p.id]);
      await pool.execute('DELETE FROM official_publications WHERE brand_id=?',[brandId]);
      await pool.end();
    }
  });
}
