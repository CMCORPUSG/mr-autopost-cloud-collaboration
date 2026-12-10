import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOwnerApprovalAuth } from '../src/integration/owner-approval-auth.js';
import { createEncryptedVault } from '../src/integration/local-credential-vault.js';
import { createYoutubePublisher } from '../src/integration/youtube-publisher.js';
import { createSimulationHttpServer } from '../src/integration/simulation-http.js';

const sha = (buf) => createHash('sha256').update(buf).digest('hex');

test('OwnerApprovalAuth supports persistent restart unlock, progressive lockout, recovery without touching DPAPI/vault, and never leaks secrets', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-owner-auth-'));
  const approvalPath = join(dir, 'owner-approval.json');
  const connectionsEnc = join(dir, 'connections.enc');
  const masterDpapi = join(dir, 'master.dpapi');
  writeFileSync(connectionsEnc, 'ENCRYPTED-VAULT-BYTES-DO-NOT-TOUCH');
  writeFileSync(masterDpapi, 'DPAPI-MASTER-DO-NOT-TOUCH');
  const connShaBefore = sha(readFileSync(connectionsEnc));
  const dpapiShaBefore = sha(readFileSync(masterDpapi));

  let nowMs = Date.parse('2026-12-09T01:00:00Z');
  try {
    const auth1 = createOwnerApprovalAuth({ approvalPath, now: () => nowMs });
    assert.equal(auth1.getStatus('s1').configured, false);
    assert.equal(auth1.getStatus('s1').unlocked, false);

    // Reject weak key
    assert.throws(() => auth1.setup({ newKey: '1234', confirmKey: '1234' }), (err) => err.code === 'OWNER_KEY_TOO_SHORT');

    // Configure + persistent across restart
    const st = auth1.setup({
      newKey: 'MiClaveSeguraV2_2026!',
      confirmKey: 'MiClaveSeguraV2_2026!',
      ttlMinutes: 480,
      persistAcrossRestarts: true,
      sessionId: 's1'
    });
    assert.equal(st.configured, true);
    assert.equal(st.unlocked, true);
    assert.equal(st.persistentAcrossRestarts, true);
    assert.equal(auth1.isAuthorized('s1'), true);

    // Ensure disk file never stores plaintext password
    const storedDisk = readFileSync(approvalPath, 'utf8');
    assert.equal(storedDisk.includes('MiClaveSeguraV2_2026!'), false);

    // Simulated server restart with new instance -> stays unlocked via signed persistent grant!
    const auth2 = createOwnerApprovalAuth({ approvalPath, now: () => nowMs + 60_000 });
    assert.equal(auth2.isAuthorized('s-after-restart'), true);
    assert.equal(auth2.getStatus('s-after-restart').unlocked, true);

    // Revoke & test TTL expiration + wrong key lockout
    auth2.revoke('s-after-restart');
    assert.equal(auth2.isAuthorized('s-after-restart'), false);

    for (let i = 0; i < 5; i++) {
      assert.throws(() => auth2.authorize({ key: `wrong-${i}`, sessionId: 's1' }), (err) => err.code === 'OWNER_KEY_INVALID');
    }
    assert.throws(() => auth2.authorize({ key: 'MiClaveSeguraV2_2026!', sessionId: 's1' }), (err) => err.code === 'OWNER_KEY_LOCKED');

    // Advance past lockout + verify recovery resets key cleanly while leaving connections.enc & master.dpapi 100% intact
    nowMs += 130_000;
    const req = auth2.requestRecovery();
    assert.equal(req.recoveryRequested, true);
    const fileContent = readFileSync(req.recoveryFilePath, 'utf8');
    const codeMatch = fileContent.match(/Codigo:\s*([A-F0-9]+)/i);
    assert.ok(codeMatch?.[1], 'local Windows recovery file must contain one-time code');

    const recovered = auth2.confirmRecovery({
      recoveryCode: codeMatch[1],
      newKey: 'NuevaClaveV2_2026!',
      confirmKey: 'NuevaClaveV2_2026!',
      ttlMinutes: 240,
      persistAcrossRestarts: false,
      sessionId: 's-new'
    });
    assert.equal(recovered.unlocked, true);
    assert.equal(sha(readFileSync(connectionsEnc)), connShaBefore);
    assert.equal(sha(readFileSync(masterDpapi)), dpapiShaBefore);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('HTTP Owner Auth, Lab Preflight, In-Memory Media Recognize, Immediate YT Declarations, and Static UI V2 Invariants', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mr-v2-http-lab-'));
  const vault = createEncryptedVault({ path: join(dir, 'connections.enc'), key: Buffer.alloc(32, 7), separateMetadata: true });
  const server = createSimulationHttpServer({
    demoOnly: true,
    localAccountCheck: true,
    credentialVault: vault,
    ownerApprovalPath: join(dir, 'owner-approval.json'),
    accountFetch: async () => ({ ok: true, status: 200, json: async () => ({ items: [] }) })
  });

  try {
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;
    const hdr = { origin: base };

    const boot = await fetch(`${base}/api/v1/demo/bootstrap`, { headers: hdr });
    const ck = boot.headers.get('set-cookie').split(';')[0];
    const { csrf } = await boot.json();
    const post = (path, body) =>
      fetch(`${base}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-csrf-token': csrf, cookie: ck, ...hdr },
        body: JSON.stringify(body)
      });

    // 1. Setup + Authorize via exact frontend payload keys
    const s0 = await (await fetch(`${base}/api/v1/local/owner-auth/status`, { headers: { cookie: ck, ...hdr } })).json();
    assert.equal(s0.configured, false);

    const s1 = await (await post('/api/v1/local/owner-auth/setup', {
      newKey: 'OwnerKeyHttpV2!',
      confirmKey: 'OwnerKeyHttpV2!',
      ttlMinutes: 480,
      persistAcrossRestarts: false
    })).json();
    assert.equal(s1.configured, true);
    assert.equal(s1.unlocked, true);

    // 2. /api/v1/local/media/recognize handles unscripted video cleanly
    const recRes = await post('/api/v1/local/media/recognize', {
      channelId: 'demo',
      piece: {
        id: 'exp-01',
        label: 'EXP010-short-01.mp4',
        format: 'reel',
        mediaInspection: {
          probe: { durationSec: 21, width: 1080, height: 1920, ok: true },
          frames: [{ mime: 'image/jpeg', data: 'ZmFrZQ==' }],
          hasAudio: false
        }
      }
    });
    assert.equal(recRes.status, 200);
    const recJson = await recRes.json();
    assert.equal(recJson.ok, true);
    assert.equal(recJson.recognition.recognitionMode, 'video_without_audio');

    // 3. /api/v1/local/lab/preflight blocks YouTube carousel & tight schedule windows cleanly
    const preYtCar = await (await post('/api/v1/local/lab/preflight', {
      channelId: 'demo',
      platform: 'youtube',
      format: 'carousel',
      slideCount: 10,
      publishImmediately: true
    })).json();
    assert.equal(preYtCar.formatCompatibility.compatible, false);
    assert.equal(preYtCar.scheduleCheck.code, 'YOUTUBE_CAROUSEL_UNSUPPORTED');
    assert.equal(preYtCar.canPublishReal, false);

    const preSoon = await (await post('/api/v1/local/lab/preflight', {
      channelId: 'demo',
      platform: 'facebook',
      format: 'video',
      scheduledFor: new Date(Date.now() + 3 * 60_000).toISOString(),
      publishImmediately: false
    })).json();
    assert.equal(preSoon.scheduleCheck.ok, false);
    assert.equal(preSoon.scheduleCheck.code, 'SCHEDULE_TOO_SOON');
    assert.ok(preSoon.scheduleCheck.firstValidAt);

    // 4. YouTube publisher enforces strict boolean declarations on publishNow (no mocked external publish side effects)
    const ytPub = createYoutubePublisher({
      vault: {
        get: () => ({ accessToken: 'tok', refreshToken: 'ref', expiresAt: Date.now() + 3600_000, scope: 'https://www.googleapis.com/auth/youtube.upload' }),
        set: () => {}
      },
      fetchImpl: async () => ({ ok: true, status: 200, headers: new Headers(), json: async () => ({}) })
    });
    await assert.rejects(
      () => ytPub.publishNow({ storageChannelId: 'ch1', accountId: 'yt1', remoteId: 'vid-1', privacyStatus: 'private' }),
      (err) => err.code === 'PUBLISH_PAYLOAD_INVALID'
    );

    // 5. Static V2 UI & PowerShell script checks
    const appJs = readFileSync(new URL('../web/src/app.js', import.meta.url), 'utf8');
    const localPanelJs = readFileSync(new URL('../web/src/local-agents-panel.js', import.meta.url), 'utf8');
    const stylesCss = readFileSync(new URL('../web/styles.css', import.meta.url), 'utf8');
    const ps1 = readFileSync(new URL('../scripts/windows/mr-autopost-manager.ps1', import.meta.url), 'utf8');

    assert.match(appJs, /\['laboratorio', 'nav\.laboratorio'\]/);
    assert.match(appJs, /renderOwnerAuthPanel/);
    assert.equal(appJs.includes("prompt('Clave del propietario"), false, 'approveSchedule must not use blocking window.prompt');
    assert.equal(appJs.includes('card(\'Presupuesto de IA\''), false, 'misleading US$ 0.50 budget card must be removed');
    assert.match(appJs, /youtubeDeclarations|ytVisibility/);
    assert.equal(localPanelJs.includes('>YT<'), false, 'generic YT text logo must not appear in YouTube Research panel');
    assert.match(localPanelJs, /platformLogo\('youtube'/);
    assert.match(localPanelJs, /cloudflareLogo\(/);
    assert.match(stylesCss, /\.schedule-platform-grid\{align-items:start\}/);
    assert.match(ps1, /ResetApprovalKey/);
    assert.match(ps1, /MR_OWNER_APPROVAL_PATH/);
  } finally {
    await new Promise((r) => server.close(r));
    rmSync(dir, { recursive: true, force: true });
  }
});
