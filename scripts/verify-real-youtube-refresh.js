// Live acceptance probe: run only with the server stopped and the existing DPAPI-unlocked vault.
// No mocks, no media upload, no secrets printed. Exit nonzero for missing credentials or failed verification.
import {vaultFromEnvironment} from '../src/integration/local-credential-vault.js';
import {refreshGoogleAccount} from '../src/integration/local-google-oauth.js';
import {verifyLocalAccount} from '../src/integration/local-account-check.js';
const fail=code=>Object.assign(new Error(code),{code});
try {
  const channel=process.argv[2];
  if(!channel||!/^[a-zA-Z0-9_-]+$/.test(channel))throw fail('CHANNEL_REQUIRED');
  const vault=vaultFromEnvironment(), key='social:'+channel+':youtube';
  const previous=vault?.get(key);
  if(!previous?.oauth?.refreshToken||!previous.accounts?.length)throw fail('SAVED_OAUTH_REQUIRED');
  const next=await refreshGoogleAccount(previous);
  const check=await verifyLocalAccount({platform:'youtube',token:next.token});
  const oldIds=previous.accounts.map(a=>a.id).sort().join(',');
  if(!check.verified||check.accounts.map(a=>a.id).sort().join(',')!==oldIds)throw fail('CHANNEL_IDENTITY_MISMATCH');
  vault.set(key,{...next,accounts:check.accounts,verifiedAt:check.verifiedAt});
  const saved=vault.get(key);
  if(saved?.oauth?.expiresAt!==next.oauth.expiresAt||!saved.oauth.refreshToken)throw fail('PERSISTENCE_FAILED');
  console.log(JSON.stringify({result:'REAL_REFRESH_VERIFIED',expiresAt:new Date(saved.oauth.expiresAt).toISOString(),scopes:saved.oauth.scopes,channelIdentityVerified:true}));
} catch(e){console.error('REAL_REFRESH_FAILED: '+(typeof e.code==='string'&&/^[A-Z_]+$/.test(e.code)?e.code:'UNEXPECTED_ERROR'));process.exitCode=1;}
