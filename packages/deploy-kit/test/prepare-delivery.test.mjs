import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '../prepare-delivery.mjs');
const CONTEXT = { customerId: 'customer-acme', integrationId: 'acme-erp-assistant', hostApp: 'acme-erp' };
const TOOL = {
  name: 'acme.orders.count', version: '1.0.0', description: 'Count orders.', resource: 'orders', operation: 'read',
  inputSchema: { type: 'object', properties: {}, required: [], additionalProperties: false },
  outputSchema: { type: 'object', properties: { total: { type: 'integer' } }, required: ['total'], additionalProperties: false },
  requiredPermissions: ['menu:ACME_ORDERS:read'], riskLevel: 'low', hasSideEffect: false, requiresConfirmation: false,
  requiresApproval: false, connectorKey: 'business', timeoutMs: 5000
};

function customerRepo({ operations = [{ key: TOOL.name, version: TOOL.version }], bundleCustomer = CONTEXT.customerId } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'customer-acme-'));
  const write = (path, value) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), typeof value === 'string' ? value : JSON.stringify(value, null, 2));
  };
  write(`tools/${TOOL.name}/1.0.0.json`, TOOL);
  write('provision/demo.json', { schemaVersion: 1, ...CONTEXT, customerId: bundleCustomer, tools: [{ definition: `../tools/${TOOL.name}/1.0.0.json`,
    policy: { enabled: true, requiredRoles: [], requiredPermissionScopes: [] } }] });
  write('capability-packs/acme-erp/1.0.0.json', { pack: 'acme' });
  write('assistant-experience/1.0.0.json', { greeting: 'hello' });
  write('deploy/demo/deploy-profile.json', { schemaVersion: 1, composeProject: 'acme-assistant-demo',
    context: { ...CONTEXT, connectorInstanceId: 'acme-erp-connector-1' },
    connector: { image: 'assistant-acme-runtime', key: 'business', operations, centralServiceProfileKey: 'central-acme-v1',
      binding: { issuer: 'urn:acme:binding', audience: 'urn:acme:connector-binding', keyDomain: 'acme-binding-signing', providerKey: 'acme-bootstrap-v1' },
      manifestFiles: ['/app/integration/orders.manifest.json'],
      credentialProfiles: [{ credentialProfileRef: 'acme-bearer-v1', credentialProviderKey: 'acme-bootstrap-v1', applicationStrategyKey: 'acme-bearer-v1', credentialKind: 'bearer-v1' }],
      upstreams: [{ upstreamServiceRef: 'acme-erp-api', basePath: '/api', addressMode: 'public_only' }], environment: {} },
    bridge: { menuDetailPath: '/acme/MenuDetail' },
    core: { capabilityPacks: [{ file: 'acme-erp.json', source: 'capability-packs/acme-erp/1.0.0.json' }], assistantExperience: 'assistant-experience/1.0.0.json' } });
  return root;
}

const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
const outDir = () => join(mkdtempSync(join(tmpdir(), 'delivery-')), 'out');

describe('deploy-kit prepare-delivery', () => {
  it('assembles kit, customer profile, bundle with relocated Tool paths, experience, packs and a checksum manifest', () => {
    const out = outDir();
    const result = run('--customer', customerRepo(), '--environment', 'demo', '--out', out);
    assert.equal(result.status, 0, result.stderr);
    for (const file of ['deploy.sh', 'compose.yaml', 'provision/provision.mjs', 'provision/provision-plan.mjs', 'customer/deploy-profile.json',
      'provision/assistant-experience.json', 'packs/acme-erp.json', `provision/tools/${TOOL.name}/1.0.0.json`, 'config/compose.env.example']) {
      assert.ok(existsSync(join(out, file)), file);
    }
    assert.ok(statSync(join(out, 'deploy.sh')).mode & 0o100, 'deploy.sh is executable');
    const bundle = JSON.parse(readFileSync(join(out, 'provision/bundle.json'), 'utf8'));
    assert.deepEqual(bundle.tools.map((tool) => tool.definition), [`tools/${TOOL.name}/1.0.0.json`]);
    const manifest = JSON.parse(readFileSync(join(out, 'DELIVERY.json'), 'utf8'));
    assert.equal(manifest.environment, 'demo');
    assert.equal(manifest.files['packs/acme-erp.json'], createHash('sha256').update(readFileSync(join(out, 'packs/acme-erp.json'))).digest('hex'));
  });

  it('refuses a profile whose operations differ from the bundled Tools', () => {
    const result = run('--customer', customerRepo({ operations: [{ key: 'acme.other', version: '1.0.0' }] }), '--environment', 'demo', '--out', outDir());
    assert.equal(result.status, 1);
    assert.match(result.stderr, /connector\.operations/);
  });

  it('refuses a bundle for a different Customer than the profile', () => {
    const result = run('--customer', customerRepo({ bundleCustomer: 'customer-globex' }), '--environment', 'demo', '--out', outDir());
    assert.equal(result.status, 1);
    assert.match(result.stderr, /customerId/);
  });

  it('refuses a non-empty output directory', () => {
    const out = outDir();
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, 'existing'), 'x');
    const result = run('--customer', customerRepo(), '--environment', 'demo', '--out', out);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /必須是空的/);
  });
});
