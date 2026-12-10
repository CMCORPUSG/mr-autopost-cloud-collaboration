import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
  existsSync,
  readdirSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  createEncryptedVault,
  diagnoseVaultFile,
  MIN_VAULT_BACKUPS
} from '../src/integration/local-credential-vault.js';

const execFileAsync = promisify(execFile);

test('Vault hardening: atomic write, >=10 verified encrypted backups rotation, and persistence across restart', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-vault-hard-'));
  const vaultPath = join(dir, 'connections.enc');
  const key = randomBytes(32);
  try {
    const v = createEncryptedVault({ path: vaultPath, key, maxBackups: 12 });
    // Perform 16 mutations to test rotation while retaining >= 10 verified encrypted backups
    for (let i = 1; i <= 16; i++) {
      v.set(`cred:${i}`, { token: `secret-token-${i}`, updated: i });
    }

    const backups = v.verifyBackups().primary;
    const versioned = backups.filter((b) => b.kind === 'versioned_backup');
    assert.ok(versioned.length >= MIN_VAULT_BACKUPS, `Expected >=${MIN_VAULT_BACKUPS} backups, got ${versioned.length}`);
    assert.ok(versioned.length <= 12, `Expected <=12 rotated backups, got ${versioned.length}`);
    assert.ok(versioned.every((b) => b.valid === true), 'Every retained backup must pass authenticated GCM decryption');

    // Never store plaintext secrets in primary or backups
    assert.equal(readFileSync(vaultPath, 'utf8').includes('secret-token-16'), false);
    for (const b of backups) {
      assert.equal(readFileSync(b.path, 'utf8').includes('secret-token-16'), false);
    }

    // Reopen across restart
    const reopened = createEncryptedVault({ path: vaultPath, key, maxBackups: 12 });
    assert.equal(reopened.get('cred:1').token, 'secret-token-1');
    assert.equal(reopened.get('cred:16').token, 'secret-token-16');
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('Vault hardening: intentional corruption recovers automatically from latest valid backup, archives corrupted copy, and reports incident', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-vault-corrupt-'));
  const vaultPath = join(dir, 'connections.enc');
  const key = randomBytes(32);
  try {
    const v = createEncryptedVault({ path: vaultPath, key });
    v.set('social:brand1:youtube', { token: 'yt-real-token-keep', accountId: 'UC123' });
    v.set('social:brand1:facebook', { token: 'fb-real-token-keep', accountId: 'FB456' });

    // Simulate the real-world incident: truncated/invalid JSON corruption in primary file
    writeFileSync(vaultPath, '{"version":1,"iv":"broken-json', 'utf8');

    const diagBefore = diagnoseVaultFile({ path: vaultPath, key });
    assert.equal(diagBefore.ok, false);
    assert.equal(diagBefore.reason, 'VAULT_JSON_INVALID');
    assert.equal(diagBefore.recoverable, true);
    assert.ok(diagBefore.validBackupsCount >= 1);
    assert.equal(JSON.stringify(diagBefore).includes('yt-real-token-keep'), false);

    const incidents = [];
    const recovered = createEncryptedVault({
      path: vaultPath,
      key,
      onIncident: (inc) => incidents.push(inc)
    });

    assert.equal(incidents.length, 1);
    assert.equal(incidents[0].recovered, true);
    assert.equal(incidents[0].primaryFailureReason, 'VAULT_JSON_INVALID');
    assert.ok(incidents[0].archivedCorruptedPath && existsSync(incidents[0].archivedCorruptedPath));
    // Verify credentials survived intact!
    assert.equal(recovered.get('social:brand1:youtube').token, 'yt-real-token-keep');
    assert.equal(recovered.get('social:brand1:facebook').token, 'fb-real-token-keep');
    assert.equal(recovered.getHealth().recoveryIncidents.length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('Vault hardening: never silently reinitializes damaged vault without backups; differentiates wrong key vs corruption vs empty/NUL', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-vault-failclosed-'));
  const vaultPath = join(dir, 'connections.enc');
  const key = randomBytes(32);
  const wrongKey = randomBytes(32);
  try {
    // 1. Corrupt primary with NO backups at all
    writeFileSync(vaultPath, Buffer.alloc(4096, 0)); // All-zero NUL-filled truncated file
    assert.throws(
      () => createEncryptedVault({ path: vaultPath, key }),
      (err) => err.code === 'VAULT_UNLOCK_FAILED' && err.reason === 'VAULT_EMPTY_OR_TRUNCATED' && err.diagnostic?.reinitialized === false
    );
    // File MUST NOT be silently overwritten!
    assert.equal(readFileSync(vaultPath).length, 4096);

    // 2. Invalid JSON envelope with no backups
    writeFileSync(vaultPath, 'NOT_JSON_CORRUPT_DATA', 'utf8');
    assert.throws(
      () => createEncryptedVault({ path: vaultPath, key }),
      (err) => err.code === 'VAULT_UNLOCK_FAILED' && err.reason === 'VAULT_JSON_INVALID' && err.diagnostic?.reinitialized === false
    );
    assert.equal(readFileSync(vaultPath, 'utf8'), 'NOT_JSON_CORRUPT_DATA');

    // 3. Valid vault opened with wrong key -> VAULT_DECRYPT_AUTH_FAILED, never overwrites
    rmSync(vaultPath);
    const valid = createEncryptedVault({ path: vaultPath, key });
    valid.set('ai', { gpt: { key: 'sk-test-keep' } });
    assert.throws(
      () => createEncryptedVault({ path: vaultPath, key: wrongKey }),
      (err) => err.code === 'VAULT_UNLOCK_FAILED' && err.reason === 'VAULT_DECRYPT_AUTH_FAILED'
    );
    // Still intact with real key
    assert.equal(createEncryptedVault({ path: vaultPath, key }).get('ai').gpt.key, 'sk-test-keep');
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('Vault hardening: leftover incomplete .tmp files from interrupted writes never corrupt or block opening', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-vault-tmp-'));
  const vaultPath = join(dir, 'connections.enc');
  const key = randomBytes(32);
  try {
    const v = createEncryptedVault({ path: vaultPath, key });
    v.set('social:demo:youtube', { token: 'yt-ok-token' });
    // Simulate crashed write leaving incomplete temp files
    writeFileSync(`${vaultPath}.99999.abcdef123456.tmp`, '{"version":1,"iv":"partial', 'utf8');
    writeFileSync(`${vaultPath}.88888.deadbeef0000.tmp`, Buffer.alloc(128, 0));

    const reopened = createEncryptedVault({ path: vaultPath, key });
    assert.equal(reopened.get('social:demo:youtube').token, 'yt-ok-token');
    reopened.set('social:demo:instagram', { token: 'ig-ok-token' });
    assert.equal(createEncryptedVault({ path: vaultPath, key }).get('social:demo:instagram').token, 'ig-ok-token');
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('Vault hardening: concurrent multi-process writers serialize via lock without corruption or lost updates', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-vault-conc-'));
  const vaultPath = join(dir, 'connections.enc');
  const keyHex = randomBytes(32).toString('hex');
  const moduleUrl = new URL('../src/integration/local-credential-vault.js', import.meta.url).href;
  try {
    const workerCode = `
      import { createEncryptedVault } from ${JSON.stringify(moduleUrl)};
      const id = process.argv[1];
      const v = createEncryptedVault({ path: process.argv[2], key: Buffer.from(process.argv[3], 'hex') });
      for (let i = 0; i < 6; i++) {
        v.set('worker:' + id + ':' + i, { worker: id, step: i });
      }
    `;
    await Promise.all([
      execFileAsync(process.execPath, ['--input-type=module', '-e', workerCode, 'A', vaultPath, keyHex]),
      execFileAsync(process.execPath, ['--input-type=module', '-e', workerCode, 'B', vaultPath, keyHex]),
      execFileAsync(process.execPath, ['--input-type=module', '-e', workerCode, 'C', vaultPath, keyHex])
    ]);

    const finalVault = createEncryptedVault({ path: vaultPath, key: Buffer.from(keyHex, 'hex') });
    for (const w of ['A', 'B', 'C']) {
      for (let i = 0; i < 6; i++) {
        assert.deepEqual(finalVault.get(`worker:${w}:${i}`), { worker: w, step: i });
      }
    }
    const diag = diagnoseVaultFile({ path: vaultPath, key: Buffer.from(keyHex, 'hex') });
    assert.equal(diag.ok, true);
    assert.equal(diag.keyCount, 18);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('Vault hardening: compatible and reversible separation of credentials vs editorial metadata', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-vault-split-'));
  const vaultPath = join(dir, 'connections.enc');
  const metaPath = join(dir, 'editorial-state.enc');
  const key = randomBytes(32);
  try {
    // Legacy unified vault containing both credentials AND heavy editorial batch/memory metadata
    const legacy = createEncryptedVault({ path: vaultPath, key, separateMetadata: false });
    legacy.set('social:brand1:youtube', { token: 'yt-cred-secret' });
    legacy.set('local-agents:editorial-batch:v1', { batches: [{ batchId: 'b-1', payload: 'x'.repeat(20_000) }] });
    legacy.set('local-agents:collective-memory:v1', { version: '1.0.0', channels: { editorial: { recommendations: ['r1'] } } });
    const legacyBytes = readFileSync(vaultPath).length;

    // Open with split storage enabled: compatible fallback reads work immediately
    const split = createEncryptedVault({ path: vaultPath, key, separateMetadata: true, metadataPath: metaPath });
    assert.equal(split.get('social:brand1:youtube').token, 'yt-cred-secret');
    assert.equal(split.get('local-agents:editorial-batch:v1').batches[0].batchId, 'b-1');

    // Run verified migration to sidecar
    const mig = split.migrateMetadataToSidecar();
    assert.equal(mig.migrated, true);
    assert.equal(mig.reversible, true);
    assert.ok(mig.movedKeys.includes('local-agents:editorial-batch:v1'));
    assert.ok(mig.movedKeys.includes('local-agents:collective-memory:v1'));
    assert.ok(existsSync(metaPath));

    // Primary connections.enc is now dramatically smaller and untouched by subsequent editorial writes!
    const primaryAfterMigBytes = readFileSync(vaultPath).length;
    assert.ok(primaryAfterMigBytes < legacyBytes / 2);
    const primaryRawBefore = readFileSync(vaultPath, 'utf8');
    split.set('local-agents:editorial-batch:v1', { batches: [{ batchId: 'b-2', payload: 'y'.repeat(30_000) }] });
    assert.equal(readFileSync(vaultPath, 'utf8'), primaryRawBefore, 'Editorial batch write must NOT rewrite primary credentials file');

    // Reversible rollback merges metadata cleanly back into primary unified vault
    const rb = split.rollbackMetadataToUnified();
    assert.equal(rb.rolledBack, true);
    assert.ok(rb.restoredKeys.includes('local-agents:editorial-batch:v1'));
    const unifiedAgain = createEncryptedVault({ path: vaultPath, key, separateMetadata: false });
    assert.equal(unifiedAgain.get('social:brand1:youtube').token, 'yt-cred-secret');
    assert.equal(unifiedAgain.get('local-agents:editorial-batch:v1').batches[0].batchId, 'b-2');
    assert.ok(readdirSync(join(dir, 'backups')).length >= 1);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});
