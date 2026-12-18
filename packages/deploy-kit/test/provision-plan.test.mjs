import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { compareVersions, contextConflicts, loadBundle, supersededTools, toolConflicts, toolWrites } from '../provision/provision-plan.mjs';

const CONTEXT = { customerId: 'company-x', integrationId: 'company-x-erp-assistant', hostApp: 'company-x-erp' };
const POLICY = Object.freeze({ enabled: true, requiredRoles: [], requiredPermissionScopes: [] });

function toolDefinition(name, overrides = {}) {
  return {
    name, version: '1.0.0', description: `Read ${name}.`, resource: 'orders', operation: 'read',
    inputSchema: { type: 'object', properties: {}, required: [], additionalProperties: false },
    outputSchema: { type: 'object', properties: { total: { type: 'integer' } }, required: ['total'], additionalProperties: false },
    requiredPermissions: ['menu:COMPANY_X_ORDERS:read'], riskLevel: 'low', hasSideEffect: false, requiresConfirmation: false,
    requiresApproval: false, connectorKey: 'business', timeoutMs: 5000, ...overrides
  };
}

function writeBundle(tools, bundle = {}) {
  const root = mkdtempSync(join(tmpdir(), 'provision-bundle-'));
  const entries = tools.map(({ definition, policy }) => {
    const path = `tools/${definition.name}/${definition.version}.json`;
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), JSON.stringify(definition));
    return { definition: path, policy: policy ?? POLICY };
  });
  const file = join(root, 'bundle.json');
  writeFileSync(file, JSON.stringify({ schemaVersion: 1, ...CONTEXT, tools: entries, ...bundle }));
  return file;
}

const stored = (definition, policies = [POLICY], isActive = true) => ({ ...definition, isActive, customerPolicies: policies });
const writeFlags = (writes) => writes.map((write) => [write.createDefinition, write.createPolicy]);

describe('deploy-kit provisioning plan', () => {
  const orders = toolDefinition('company-x.orders.count');
  const invoices = toolDefinition('company-x.invoices.count');

  it('loads the bundle and the Tool definitions it references', () => {
    const bundle = loadBundle(writeBundle([{ definition: orders }, { definition: invoices }]));
    assert.equal(bundle.customerId, 'company-x');
    assert.deepEqual(bundle.tools.map((tool) => tool.definition.name), ['company-x.orders.count', 'company-x.invoices.count']);
  });

  it('rejects a Tool that is not read-only', () => {
    for (const overrides of [{ operation: 'update' }, { hasSideEffect: true }, { requiresConfirmation: true }, { requiresApproval: true }]) {
      assert.throws(() => loadBundle(writeBundle([{ definition: toolDefinition('company-x.orders.write', overrides) }])), /不是唯讀/);
    }
  });

  it('rejects duplicate Tool versions, missing fields, a malformed policy and an unknown schema version', () => {
    assert.throws(() => loadBundle(writeBundle([{ definition: orders }, { definition: orders }])), /重複/);
    const withoutTimeout = { ...orders };
    delete withoutTimeout.timeoutMs;
    assert.throws(() => loadBundle(writeBundle([{ definition: withoutTimeout }])), /缺少欄位：timeoutMs/);
    assert.throws(() => loadBundle(writeBundle([{ definition: orders, policy: { enabled: 'yes' } }])), /policy/);
    assert.throws(() => loadBundle(writeBundle([{ definition: orders }], { schemaVersion: 2 })), /schemaVersion/);
  });

  it('requires the bundle to match the host identity plan', () => {
    const bundle = loadBundle(writeBundle([{ definition: orders }]));
    assert.deepEqual(contextConflicts(bundle, CONTEXT), []);
    assert.equal(contextConflicts(bundle, { ...CONTEXT, customerId: 'company-y' }).length, 1);
  });

  it('creates what is missing and reports nothing to do when the database already matches (idempotent)', () => {
    const bundle = loadBundle(writeBundle([{ definition: orders }, { definition: invoices }]));
    assert.deepEqual(writeFlags(toolWrites([], bundle)), [[true, true], [true, true]]);
    const existing = [stored(orders), stored(invoices)];
    assert.deepEqual(toolConflicts(existing, bundle), []);
    assert.deepEqual(writeFlags(toolWrites(existing, bundle)), [[false, false], [false, false]]);
    assert.deepEqual(writeFlags(toolWrites([stored(orders, [])], bundle)), [[false, true], [true, true]]);
  });

  it('refuses a stored version whose content differs instead of overwriting it', () => {
    const bundle = loadBundle(writeBundle([{ definition: orders }]));
    const conflicts = toolConflicts([stored({ ...orders, description: 'Changed.' })], bundle);
    assert.equal(conflicts.length, 1);
    assert.match(conflicts[0], /description 不同/);
  });

  it('leaves a lower stored version of a bundled Tool unchanged as superseded, never a conflict', () => {
    const bundle = loadBundle(writeBundle([{ definition: orders }]));
    const older = stored({ ...orders, version: '0.9.0', description: 'Older.' }, [], false);
    assert.deepEqual(toolConflicts([older, stored(orders)], bundle), []);
    assert.deepEqual(supersededTools([older, stored(orders)], bundle), [`${orders.name}@0.9.0`]);
    assert.deepEqual(toolWrites([older], bundle).map((write) => write.createDefinition), [true]);
    assert.deepEqual(supersededTools([stored({ ...orders, version: '2.0.0' })], bundle), []);
  });

  it('orders versions semantically', () => {
    assert.ok(compareVersions('1.1.0', '1.0.0') > 0);
    assert.ok(compareVersions('1.10.0', '1.9.0') > 0);
    assert.ok(compareVersions('1.0.0', '1.0.0-rc.1') > 0);
    assert.equal(compareVersions('1.0.0', '1.0.0'), 0);
    assert.ok(Number.isNaN(compareVersions('latest', '1.0.0')));
  });

  it('refuses an inactive stored Tool, a stored version absent from the bundle, and a different Customer policy', () => {
    const managerPolicy = { ...POLICY, requiredRoles: ['manager'] };
    const bundle = loadBundle(writeBundle([{ definition: orders, policy: managerPolicy }]));
    assert.match(toolConflicts([stored(orders, [managerPolicy], false)], bundle).join(), /不是啟用狀態/);
    assert.match(toolConflicts([stored({ ...orders, version: '2.0.0' })], bundle).join(), /不在 bundle 清單/);
    assert.match(toolConflicts([stored(orders, [POLICY])], bundle).join(), /Customer 政策內容不同/);
    assert.deepEqual(toolConflicts([stored(orders, [managerPolicy])], bundle), []);
  });
});
