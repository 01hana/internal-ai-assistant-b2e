import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import cli from '../dist/packages/assistant-cli/src/index.js';

// Runs against the built CLI (`npm run build` first). Each case copies the example company-x repo,
// breaks exactly one thing and checks the reported file, JSON pointer and code.

const { validateProject } = cli;
const PACKAGE = join(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = join(PACKAGE, '..', '..');
const COMPANY_X = join(REPO, 'examples/customer-company-x');
const COMPANY_Y = join(REPO, 'test/fixtures/synthetic-customers/company-y');
const MAIN = join(PACKAGE, 'dist/packages/assistant-cli/src/main.js');
const TOOL = 'tools/company-x.inventory.low-stock/1.0.0.json';
const LIST_TOOL = 'tools/company-x.inventory.reorders/1.0.0.json';
const PACK = 'capability-packs/company-x-erp-inventory/1.0.0.json';
const EXPERIENCE = 'assistant-experience/1.0.0.json';
const MANIFEST = 'connector/manifests/company-x-inventory.manifest.json';
const PROFILE = 'deploy/demo/deploy-profile.json';
const BUNDLE = 'provision/demo.json';
const SCOPE = 'query-scope/company-scope.v1.json';

const workspace = mkdtempSync(join(tmpdir(), 'assistant-cli-test-'));
after(() => rmSync(workspace, { recursive: true, force: true }));
let copies = 0;

function companyXCopy() {
  const directory = join(workspace, `company-x-${copies++}`);
  cpSync(COMPANY_X, directory, { recursive: true, filter: (source) => !/[\\/](node_modules|dist)$/.test(source) });
  return directory;
}

function edit(directory, file, change) {
  const path = join(directory, file);
  const value = JSON.parse(readFileSync(path, 'utf8'));
  writeFileSync(path, JSON.stringify(change(value) ?? value));
}

async function expectFinding(change, expected) {
  const directory = companyXCopy();
  change(directory);
  const report = await validateProject(directory);
  assert.equal(report.ok, false);
  const found = report.diagnostics.find((item) => item.file === expected.file && (expected.code === undefined || item.code === expected.code) &&
    (expected.pointer === undefined || item.pointer === expected.pointer) && (expected.pointerPrefix === undefined || item.pointer.startsWith(expected.pointerPrefix)));
  assert.ok(found, `expected ${expected.file}:${expected.pointer ?? expected.pointerPrefix ?? ''} ${expected.code ?? '(any code)'}, got\n${report.diagnostics.map((item) => `${item.file}:${item.pointer} ${item.code}`).join('\n')}`);
}

describe('assistant validate: valid repos', () => {
  it('accepts the synthetic customer', async () => {
    const report = await validateProject(COMPANY_X);
    assert.deepEqual(report.diagnostics, []);
    assert.deepEqual(report.warnings, []);
    assert.equal(report.ok, true);
    assert.equal(report.files.tools, 2);
    assert.equal(report.files.connectorManifests, 1);
  });

  it('accepts the second synthetic customer', async () => {
    const report = await validateProject(COMPANY_Y);
    assert.deepEqual(report.diagnostics, []);
    assert.equal(report.files.provisionBundles, 1);
  });
});

describe('assistant validate: one broken file per category', () => {
  const cases = [
    ['config without the required schemaVersion', (d) => edit(d, 'assistant.config.json', () => ({})),
      { file: 'assistant.config.json', pointer: '/schemaVersion', code: 'SCHEMA_INVALID' }],
    ['config pattern that matches nothing', (d) => edit(d, 'assistant.config.json', (v) => ({ ...v, paths: { tools: ['missing/*.json'] } })),
      { file: 'assistant.config.json', pointer: '/paths/tools/0', code: 'CONFIG_PATTERN_EMPTY' }],
    ['tool definition that is not JSON', (d) => writeFileSync(join(d, TOOL), '{ "name": '),
      { file: TOOL, pointer: '', code: 'JSON_INVALID' }],
    ['tool definition without timeoutMs', (d) => edit(d, TOOL, (v) => { delete v.timeoutMs; }),
      { file: TOOL, pointer: '/timeoutMs', code: 'SCHEMA_INVALID' }],
    ['bundle that references a missing tool file', (d) => edit(d, BUNDLE, (v) => { v.tools[0].definition = '../tools/missing/1.0.0.json'; }),
      { file: BUNDLE, pointer: '/tools/0/definition', code: 'BUNDLE_TOOL_MISSING' }],
    ['pack with an unknown field', (d) => edit(d, PACK, (v) => ({ ...v, extra: true })),
      { file: PACK, pointer: '', code: 'CAPABILITY_PACK_INVALID' }],
    ['pack binding to an undefined tool version', (d) => edit(d, PACK, (v) => { v.bindings[0].target.toolVersion = '9.9.9'; }),
      { file: PACK, pointer: '/bindings/0/target', code: 'TOOL_NOT_DEFINED' }],
    ['pack binding to an argument the tool does not accept', (d) => edit(d, PACK, (v) => { v.bindings[0].mappings[0].targetArgument = 'site'; }),
      { file: PACK, pointer: '', code: 'CAPABILITY_BINDING_INVALID' }],
    ['query-scope without vocabulary', (d) => edit(d, 'query-scope/company-scope.v1.json', (v) => { delete v.vocabulary; }),
      { file: 'query-scope/company-scope.v1.json', pointer: '', code: 'QUERY_SCOPE_INVALID' }],
    ['experience with an empty quick reply label', (d) => edit(d, EXPERIENCE, (v) => { v.quickReplies[1].label = ''; }),
      { file: EXPERIENCE, pointerPrefix: '/quickReplies/1' }],
    ['experience choice with a value the pack does not declare', (d) => edit(d, EXPERIENCE, (v) => { v.followUps[0].parameters.warehouse = 'east'; }),
      { file: EXPERIENCE, pointerPrefix: '/followUps/0' }],
    ['manifest that is not read-only', (d) => edit(d, MANIFEST, (v) => { v.operations[0].readOnly = false; }),
      { file: MANIFEST, pointer: '', code: 'MANIFEST_INVALID' }],
    ['deploy profile with an unknown field', (d) => edit(d, PROFILE, (v) => ({ ...v, extra: true })),
      { file: PROFILE, pointer: '/extra', code: 'SCHEMA_INVALID' }]
  ];
  for (const [name, change, expected] of cases) {
    it(name, () => expectFinding(change, expected));
  }
});

describe('assistant validate: environment cross-checks', () => {
  const cases = [
    ['environment without a bundle', (d) => renameSync(join(d, BUNDLE), join(d, 'provision/staging.json')),
      { file: PROFILE, pointer: '', code: 'PROFILE_BUNDLE_MISSING' }],
    ['profile context that differs from the bundle', (d) => edit(d, PROFILE, (v) => { v.context.hostApp = 'company-x-crm'; }),
      { file: PROFILE, pointer: '/context/hostApp', code: 'CONTEXT_MISMATCH' }],
    ['profile operations that differ from the bundle', (d) => edit(d, PROFILE, (v) => { v.connector.operations[0].version = '2.0.0'; }),
      { file: PROFILE, pointer: '/connector/operations', code: 'OPERATIONS_MISMATCH' }],
    ['profile manifest file that does not exist', (d) => edit(d, PROFILE, (v) => { v.connector.manifestFiles[0] = '/app/integration/other.manifest.json'; }),
      { file: PROFILE, pointer: '/connector/manifestFiles/0', code: 'MANIFEST_MISSING' }],
    ['manifest credential profile the profile does not provide', (d) => edit(d, PROFILE, (v) => { v.connector.credentialProfiles[0].credentialProfileRef = 'company-x-other-v1'; }),
      { file: MANIFEST, pointer: '/operations/0/credentialProfileRef', code: 'CREDENTIAL_PROFILE_UNKNOWN' }],
    ['tool on a different connector', (d) => edit(d, TOOL, (v) => { v.connectorKey = 'company-x-finance'; }),
      { file: TOOL, pointer: '/connectorKey', code: 'TOOL_CONNECTOR_MISMATCH' }],
    ['active pack source that does not exist', (d) => edit(d, PROFILE, (v) => { v.core.capabilityPacks[0].source = 'capability-packs/missing/1.0.0.json'; }),
      { file: PROFILE, pointer: '/core/capabilityPacks/0/source', code: 'PACK_SOURCE_INVALID' }],
    ['active pack that is inactive', (d) => edit(d, PACK, (v) => { v.active = false; }),
      { file: PROFILE, pointer: '/core/capabilityPacks/0/source', code: 'PACK_INACTIVE' }],
    ['display label that is empty', (d) => edit(d, TOOL, (v) => { v.outputSchema.properties.lowStockItems['x-label'] = ''; }),
      { file: TOOL, pointer: '/outputSchema/properties/lowStockItems/x-label', code: 'TOOL_DISPLAY_INVALID' }],
    ['value labels for a value the field does not have', (d) => edit(d, TOOL, (v) => { v.outputSchema.properties.metricKey['x-value-labels'] = { other: '其他' }; }),
      { file: TOOL, pointer: '/outputSchema/properties/metricKey/x-value-labels', code: 'TOOL_DISPLAY_INVALID' }],
    ['unknown display format', (d) => edit(d, TOOL, (v) => { v.outputSchema.properties.lowStockItems['x-format'] = 'currency'; }),
      { file: TOOL, pointer: '/outputSchema/properties/lowStockItems/x-format', code: 'TOOL_DISPLAY_INVALID' }],
    ['list fields the list items do not have', (d) => edit(d, LIST_TOOL, (v) => { v.outputSchema.properties.items['x-list-fields'] = ['orderNo', 'missing']; }),
      { file: LIST_TOOL, pointer: '/outputSchema/properties/items/x-list-fields', code: 'TOOL_DISPLAY_INVALID' }],
    ['list fields on a field that is not a list', (d) => edit(d, LIST_TOOL, (v) => { v.outputSchema.properties.totalCount['x-list-fields'] = ['orderNo']; }),
      { file: LIST_TOOL, pointer: '/outputSchema/properties/totalCount/x-list-fields', code: 'TOOL_DISPLAY_INVALID' }],
    ['query-scope source that does not exist', (d) => edit(d, PROFILE, (v) => { v.core.queryScopePolicies[0].source = 'query-scope/missing.json'; }),
      { file: PROFILE, pointer: '/core/queryScopePolicies/0/source', code: 'QUERY_SCOPE_SOURCE_INVALID' }],
    ['query-scope file name that clashes with an Active Pack', (d) => edit(d, PROFILE, (v) => { v.core.queryScopePolicies[0].file = v.core.capabilityPacks[0].file; }),
      { file: PROFILE, pointer: '/core/queryScopePolicies/0/file', code: 'QUERY_SCOPE_FILE_CLASH' }],
    ['query-scope for another context', (d) => edit(d, SCOPE, (v) => { v.applyTo[0].hostApp = 'company-x-crm'; }),
      { file: SCOPE, pointer: '/applyTo/0', code: 'QUERY_SCOPE_CONTEXT_MISMATCH' }],
    ['query-scope for a binding the Active Packs do not have', (d) => edit(d, SCOPE, (v) => { v.applyTo[0].bindingId = 'inventory.other'; }),
      { file: SCOPE, pointer: '/applyTo/0', code: 'QUERY_SCOPE_BINDING_UNKNOWN' }],
    ['the same query-scope listed twice', (d) => edit(d, PROFILE, (v) => { v.core.queryScopePolicies.push({ ...v.core.queryScopePolicies[0], file: 'second.json' }); }),
      { file: SCOPE, pointer: '/applyTo/0', code: 'QUERY_SCOPE_ACTIVATION_DUPLICATE' }],
    ['list Tool output field the summary never returns', (d) => edit(d, LIST_TOOL, (v) => {
      v.outputSchema.properties.items.items.properties.quantity = { type: 'integer' };
    }), { file: LIST_TOOL, pointer: '/outputSchema', code: 'TOOL_OUTPUT_NOT_IN_SUMMARY' }],
    ['list summary over the row limit', (d) => edit(d, MANIFEST, (v) => { v.operations[1].response.listSummary.maxItems = 21; }),
      { file: MANIFEST, pointer: '', code: 'MANIFEST_INVALID' }],
    ['date range parameter with a period that is not calendar based', (d) => edit(d, PACK, (v) => {
      v.capabilities[1].parameters[0].values.push({ value: 'recent_days', aliases: ['這幾天'] });
    }), { file: PACK, pointer: '', code: 'CAPABILITY_PACK_INVALID' }]
  ];
  for (const [name, change, expected] of cases) it(name, () => expectFinding(change, expected));
});

describe('Tool definition lock (Feature 019 D5)', () => {
  const LOCK = 'tools/tools.lock.json';
  const codes = (items) => items.map((item) => `${item.file} ${item.code}`);

  it('fails a locked definition whose content changed, but not one only reformatted', async () => {
    const changed = companyXCopy();
    edit(changed, TOOL, (v) => { v.description = `${v.description} (changed)`; });
    const report = await validateProject(changed);
    assert.equal(report.ok, false);
    assert.ok(codes(report.diagnostics).includes(`${TOOL} TOOL_DEFINITION_CHANGED`));

    const reformatted = companyXCopy();
    const path = join(reformatted, TOOL);
    const value = JSON.parse(readFileSync(path, 'utf8'));
    writeFileSync(path, JSON.stringify(Object.fromEntries(Object.entries(value).reverse()), null, 4));
    assert.equal((await validateProject(reformatted)).ok, true);
  });

  it('fails a locked definition whose file was removed', async () => {
    const directory = companyXCopy();
    renameSync(join(directory, TOOL), join(directory, `${TOOL}.removed`));
    const report = await validateProject(directory);
    assert.ok(report.diagnostics.some((item) => item.file === LOCK && item.code === 'TOOL_DEFINITION_REMOVED' &&
      item.pointer === '/tools/company-x.inventory.low-stock@1.0.0'));
  });

  it('warns about a definition not yet locked and about a missing lock, without failing', async () => {
    const unlocked = companyXCopy();
    edit(unlocked, LOCK, (v) => { delete v.tools['company-x.inventory.reorders@1.0.0']; });
    const report = await validateProject(unlocked);
    assert.equal(report.ok, true);
    assert.deepEqual(codes(report.warnings), [`${LIST_TOOL} TOOL_DEFINITION_UNLOCKED`]);

    const missing = companyXCopy();
    renameSync(join(missing, LOCK), join(missing, `${LOCK}.old`));
    const without = await validateProject(missing);
    assert.equal(without.ok, true);
    assert.deepEqual(codes(without.warnings), [`${LOCK} TOOLS_LOCK_MISSING`]);
  });

  it('rejects a malformed lock', async () => {
    const directory = companyXCopy();
    edit(directory, LOCK, (v) => { v.tools['company-x.inventory.low-stock@1.0.0'] = 'not-a-hash'; });
    const report = await validateProject(directory);
    assert.ok(report.diagnostics.some((item) => item.file === LOCK && item.code === 'TOOLS_LOCK_INVALID'));
  });

  it('assistant lock adds only missing entries and never rewrites a locked one', () => {
    const directory = companyXCopy();
    const lockPath = join(directory, LOCK);
    const original = JSON.parse(readFileSync(lockPath, 'utf8'));
    edit(directory, LOCK, (v) => { delete v.tools['company-x.inventory.reorders@1.0.0']; });
    edit(directory, TOOL, (v) => { v.description = `${v.description} (changed)`; });
    const result = spawnSync(process.execPath, [MAIN, 'lock', directory, '--json'], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    const report = JSON.parse(result.stdout);
    assert.deepEqual(report.added, ['company-x.inventory.reorders@1.0.0']);
    assert.deepEqual(report.changed, ['company-x.inventory.low-stock@1.0.0']);
    assert.deepEqual(JSON.parse(readFileSync(lockPath, 'utf8')), original);

    const fresh = companyXCopy();
    renameSync(join(fresh, LOCK), join(fresh, `${LOCK}.old`));
    const created = spawnSync(process.execPath, [MAIN, 'lock', fresh], { encoding: 'utf8' });
    assert.equal(created.status, 0, created.stderr);
    assert.deepEqual(JSON.parse(readFileSync(join(fresh, LOCK), 'utf8')), original);
  });
});

describe('assistant command', () => {
  const run = (...args) => spawnSync(process.execPath, [MAIN, ...args], { encoding: 'utf8' });

  it('exits 0 for a valid repo', () => {
    const result = run('validate', COMPANY_X);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /通過/);
  });

  it('prints `<file>:<pointer> <code> <message>` and exits 1 on errors', () => {
    const directory = companyXCopy();
    edit(directory, PACK, (v) => { v.bindings[0].target.toolVersion = '9.9.9'; });
    const result = run('validate', directory);
    assert.equal(result.status, 1);
    assert.match(result.stdout, new RegExp(`^${PACK.replace(/[.]/g, '\\.')}:/bindings/0/target TOOL_NOT_DEFINED \\S`, 'm'));
  });

  it('writes a machine-readable report with --json', () => {
    const directory = companyXCopy();
    edit(directory, PROFILE, (v) => { v.context.hostApp = 'company-x-crm'; });
    const result = run('validate', directory, '--json');
    assert.equal(result.status, 1);
    const report = JSON.parse(result.stdout);
    assert.equal(report.ok, false);
    assert.ok(report.diagnostics.some((item) => item.code === 'CONTEXT_MISMATCH' && item.pointer === '/context/hostApp'));
  });

  it('exits 2 on a usage error', () => {
    assert.equal(run('deploy').status, 2);
    assert.equal(run('validate', COMPANY_X, '--unknown').status, 2);
  });

  it('never loads Nest, Prisma or the database client', () => {
    const script = `require(${JSON.stringify(join(PACKAGE, 'dist/packages/assistant-cli/src/index.js'))});` +
      'process.stdout.write(JSON.stringify(Object.keys(require.cache)));';
    const result = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const loaded = JSON.parse(result.stdout);
    assert.ok(loaded.length > 0);
    for (const file of loaded) assert.doesNotMatch(file, /@nestjs|@prisma|[\\/]generated[\\/]prisma[\\/]client|[\\/]prisma[\\/]prisma\.service/);
  });
});
