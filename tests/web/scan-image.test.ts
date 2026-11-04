import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitScanDimensions } from '../../frontend/src/utils/scan-image.web.js';

test('camera-size images retain aspect ratio within the upload resolution budget', () => {
  assert.deepEqual(fitScanDimensions(4032, 3024), { width: 3200, height: 2400 });
  assert.deepEqual(fitScanDimensions(3024, 4032), { width: 2400, height: 3200 });
  assert.deepEqual(fitScanDimensions(1200, 800), { width: 1200, height: 800 });
  assert.throws(() => fitScanDimensions(0, 4000), /invalid dimensions/);
});
