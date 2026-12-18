import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { exportPlan } from '../export-images.mjs';

describe('export-images plan', () => {
  it('maps each released product image to the name compose.yaml loads, with the customer Connector image', () => {
    const plan = exportPlan('1.0.0', 'assistant-company-x-runtime');
    assert.deepEqual(plan.products, [
      { source: 'ghcr.io/ideaxpress/assistant-core:1.0.0', target: 'internal-ai-assistant-core:1.0.0' },
      { source: 'ghcr.io/ideaxpress/assistant-gateway:1.0.0', target: 'internal-ai-assistant-gateway:1.0.0-amd64' },
      { source: 'ghcr.io/ideaxpress/assistant-identity-bridge:1.0.0', target: 'internal-ai-assistant-identity-bridge:1.0.0-amd64' }
    ]);
    assert.equal(plan.connector, 'assistant-company-x-runtime:1.0.0-amd64');
    assert.equal(plan.platform, 'linux/amd64');
  });

  it('rejects a version that is not an image tag and an invalid repository', () => {
    assert.throws(() => exportPlan('1.0.0;rm', 'assistant-company-x-runtime'), /image tag/);
    assert.throws(() => exportPlan('1.0.0', 'Assistant Runtime'), /Connector/);
  });
});
