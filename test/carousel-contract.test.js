import test from 'node:test';
import assert from 'node:assert/strict';
import { carouselDigest } from '../src/core/carousel.js';
import { combineDigests } from '../web/src/manifest.js';

test('carousel digest v1 is identical in frontend and backend and order-sensitive', () => {
  const digests = Array.from({ length: 10 }, (_, i) => i.toString(16).padStart(64, '0'));
  const expected = 'e513109491be5d447de28fc2f2040b692e6c1e6b1458ac04c10444de1bc71aa2';
  assert.equal(combineDigests(digests), expected);
  assert.equal(carouselDigest(digests), expected);
  const swapped = [...digests]; [swapped[0], swapped[1]] = [swapped[1], swapped[0]];
  assert.notEqual(carouselDigest(swapped), expected);
  assert.throws(() => carouselDigest(digests.slice(1)), { code: 'INVALID_CAROUSEL' });
  assert.throws(() => combineDigests(digests.slice(1)), /INVALID_CAROUSEL/);
});
