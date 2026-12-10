// Local-only diagnostics: no social/AI requests, no media, never print vault or database credentials.
import {readFile} from 'node:fs/promises';
import {vaultFromEnvironment} from '../src/integration/local-credential-vault.js';
const fail=code=>Object.assign(Error(code),{code});
let pool;
try {
  const vault=vaultFromEnvironment();
  if(!vault)throw fail('VAULT_REQUIRED');
  // Presence is not proof that the authorization is current. Do not read or print tokens.
  const state=vault.get('brands:v1');
  console.log('OK: encrypted vault unlocked; brands metadata: '+(state?'present':'not yet initialized'));
  if(process.argv.includes('--publish')){
    const uri=new URL(process.env.MYSQL_URL??'');
    if(uri.protocol!=='mysql:'||!['127.0.0.1','localhost'].includes(uri.hostname)||uri.pathname!=='/mr_autopost_cloud_acceptance'||uri.search||uri.hash)throw fail('DEDICATED_LOCAL_DATABASE_REQUIRED');
    const mysql=await import('mysql2/promise');
    pool=mysql.createPool({uri:uri.href,timezone:'Z',dateStrings:true,connectionLimit:2,multipleStatements:false});
    await pool.query('SELECT 1');
    const sql=await readFile(new URL('../src/persistence/mysql/003_official_publishing.sql',import.meta.url),'utf8');
    for(const statement of sql.replace(/^--[^\n]*\n/gm,'').split(/;\s*(?:\r?\n|$)/).map(s=>s.trim()).filter(Boolean))await pool.query(statement);
    const [cols]=await pool.query("SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='official_publications'");
    if(!['grant_ref','verified_transfer_digest'].every(name=>cols.some(c=>c.COLUMN_NAME===name)))throw fail('LEGACY_LEDGER_SCHEMA_REVIEW_REQUIRED');
    const [indexes]=await pool.query('SHOW INDEX FROM official_publications');
    if(!indexes.some(i=>i.Key_name==='official_original_per_account'&&Number(i.Non_unique)===0))throw fail('LEDGER_UNIQUE_INDEX_REQUIRED');
    const [[count]]=await pool.query('SELECT COUNT(*) AS count FROM official_publications');
    if(Number(count.count)>0&&process.env.MR_PUBLISH_HMAC_EXISTS!=='1')throw fail('EXISTING_LEDGER_HMAC_KEY_REQUIRED');
    console.log('OK: local dedicated database connected, publication schema verified.');
  }
  console.log('No provider called. No publication initiated.');
} catch(error) {
  console.error(/^[A-Z0-9_]{1,80}$/.test(error?.code??'')?error.code:'LOCAL_PREFLIGHT_FAILED');
  process.exitCode=1;
} finally {await pool?.end();}
