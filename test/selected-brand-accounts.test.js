import test from 'node:test';
import assert from 'node:assert/strict';
import { selectedBrandAccounts } from '../web/src/selected-brand-accounts.js';
test('statistics and channel destinations show only one selected account per network', () => {
 const accounts=[{platform:'instagram',remoteId:'legacy'},{platform:'facebook',remoteId:'fb'},{platform:'youtube',remoteId:'yt'},{platform:'instagram',remoteId:'zernio'},{platform:'tiktok',remoteId:'tt'}];
 const brand={accounts,selectedAccounts:{instagram:'zernio'}};
 assert.deepEqual(selectedBrandAccounts(brand).map(a=>a.remoteId),['fb','zernio','yt','tt']);
 assert.equal(brand.accounts.length,5);
 assert.deepEqual(selectedBrandAccounts({accounts,selectedAccounts:{}}).map(a=>a.remoteId),['fb','yt','tt']);
 assert.deepEqual(selectedBrandAccounts({accounts,selectedAccounts:{instagram:'unknown'}}).map(a=>a.remoteId),['fb','yt','tt']);
});
