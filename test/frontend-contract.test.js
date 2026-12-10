import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { State } from '../src/core/states.js';
import { TARGETS } from '../src/integration/simulation-service.js';
import { ESTADOS, buildPlan } from '../web/src/simulator.js';
import { CHANNELS, SAMPLE_FILES } from '../web/src/data.js';
import { recognize } from '../web/src/recognizer.js';
import { digestFile } from '../web/src/manifest.js';

test('frontend shares canonical states and targets with backend', () => {
  assert.deepEqual(Object.keys(ESTADOS).sort(), Object.values(State).sort());
  assert.ok(buildPlan(recognize(SAMPLE_FILES), CHANNELS[0])
    .every(job => Object.hasOwn(TARGETS, job.target)));
});

test('browser SHA-256 hashes bytes in bounded chunks independent of filename', async () => {
  const bytes = new Uint8Array(2_100_003);
  for (let i = 0; i < bytes.length; i++) bytes[i] = i % 251;
  const file = name => ({ name, size: bytes.length,
    slice: (a, b) => ({ arrayBuffer: async () => bytes.slice(a, b).buffer }) });
  const expected = createHash('sha256').update(bytes).digest('hex');
  assert.equal(await digestFile(file('a.mp4'), { chunkSize: 131071 }), expected);
  assert.equal(await digestFile(file('renamed.mp4'), { chunkSize: 65535 }), expected);
});
