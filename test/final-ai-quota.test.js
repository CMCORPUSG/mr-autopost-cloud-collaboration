import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { AiConnectionManager, CollaborativeBrain } from '../src/ai/index.js';

test('shared quota includes active reservations across Google providers', () => {
  const manager = new AiConnectionManager({ masterKey: randomBytes(32) });
  for (const provider of ['gemini','antigravity']) manager.addConnection({
    connectionId: provider, provider, secret: 'fixture-only-key', dailyCallLimit: 1, dailyTokenLimit: 100 });
  const pending = manager.reserveBudget({ connectionId: 'gemini', channelId: 'neutral', estimatedTokens: 70 });
  assert.equal(manager.checkEligibility({ connectionId: 'antigravity', channelId: 'neutral' }).reason, 'DAILY_CALL_QUOTA_EXCEEDED');
  manager.releaseReservation(pending.reservationId);
  assert.equal(manager.checkEligibility({ connectionId: 'antigravity', channelId: 'neutral' }).eligible, true);
});
test('token reservations are counted before a second asynchronous execution', () => {
  const manager = new AiConnectionManager({ masterKey: randomBytes(32) });
  manager.addConnection({ connectionId: 'test', provider: 'gpt', secret: 'fixture-only-key', dailyTokenLimit: 100 });
  const pending = manager.reserveBudget({ connectionId: 'test', channelId: 'neutral', estimatedTokens: 70 });
  assert.equal(manager.checkEligibility({ connectionId: 'test', channelId: 'neutral', estimatedTokens: 31 }).reason, 'DAILY_TOKEN_QUOTA_EXCEEDED');
  manager.commitUsage(pending.reservationId, { tokensUsed: 70 });
  assert.equal(manager.checkEligibility({ connectionId: 'test', channelId: 'neutral', estimatedTokens: 31 }).reason, 'DAILY_TOKEN_QUOTA_EXCEEDED');
});
test('invalid estimates are rejected; actual overruns are recorded and block future calls', () => {
  const manager = new AiConnectionManager({ masterKey: randomBytes(32) });
  manager.addConnection({ connectionId: 'test', provider: 'gpt', secret: 'fixture-only-key' });
  for (const estimatedCostUsd of [-1, Infinity, NaN]) assert.equal(manager.checkEligibility({ connectionId:'test', channelId:'neutral', estimatedCostUsd }).eligible, false);
  const pending = manager.reserveBudget({ connectionId:'test', channelId:'neutral' });
  assert.throws(() => manager.commitUsage(pending.reservationId, { actualCostUsd: -1 }), {code:'INVALID_USAGE'});
  manager.commitUsage(pending.reservationId, { actualCostUsd: 0.01, tokensUsed: 1 });
  assert.equal(manager.getConnectionSummary('test').spendUsd, 0.01);
  assert.equal(manager.checkEligibility({ connectionId:'test', channelId:'neutral' }).reason, 'STATUS_QUOTA_EXHAUSTED');
  const brain = new CollaborativeBrain();
  assert.throws(() => brain.registerAdapter({ connectionId:'x', provider:'gpt', capabilities:['strategy'], estimatedCostPerCallUsd:-1, execute(){} }), {code:'INVALID_BUDGET'});
});
