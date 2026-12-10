import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyLocalAccount } from '../src/integration/local-account-check.js';
import { isAllowedAvatarUrl } from '../src/integration/brand-channel-manager.js';
test('Facebook reads independent official follower and published post counts',async()=>{const fetch=async url=>({ok:true,json:async()=>url.includes('/me/accounts')?{data:[{id:'42',name:'Page',fan_count:999}]}:url.includes('published_posts')?{summary:{total_count:12}}:{id:'42',followers_count:44}});const r=await verifyLocalAccount({platform:'facebook',token:'test-token-long',includeProfile:true},fetch);assert.equal(r.profiles[0].followers,44);assert.equal(r.profiles[0].posts,12);assert.equal(r.profiles[0].views,null);});
test('TikTok regional avatar hosts are restricted to official suffixes',()=>{assert.equal(isAllowedAvatarUrl('https://p16-sign.tiktokcdn-us.com/photo.webp'),true);assert.equal(isAllowedAvatarUrl('https://p16-sign.tiktokcdn-us.com.evil.invalid/photo.webp'),false);});
