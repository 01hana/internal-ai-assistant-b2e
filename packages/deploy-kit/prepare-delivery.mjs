#!/usr/bin/env node
// Assemble a delivery directory for one customer environment (run on the developer machine).
// Usage: node prepare-delivery.mjs --customer <customer dir> --environment <env> --out <empty dir> [--images <tar>]
// The customer dir holds deploy/<env>/deploy-profile.json, provision/<env>.json, tools/, capability-packs/, assistant-experience/.
// Validate the customer files with `assistant validate` first; this script re-checks only what the delivery depends on.
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import process from 'node:process';
import { BundleError, loadBundle } from './provision/provision-plan.mjs';
const say = (message = '') => process.stdout.write(`${message}\n`);
const sayError = (message) => process.stderr.write(`${message}\n`);

const KIT = dirname(fileURLToPath(import.meta.url));
const { version: KIT_VERSION } = JSON.parse(readFileSync(join(KIT, 'package.json'), 'utf8'));

/** Kit files copied to the delivery root (paths relative to the kit). */
const KIT_FILES = ['deploy.sh', 'host-init.sh', 'host-config.sh', 'host-inspect.sh', 'db-tunnel.sh', 'compose.yaml',
  'compose.company-nginx.yaml', 'connector.Caddyfile', 'nginx-host-routes.example.conf', 'README.md',
  'provision/provision.mjs', 'provision/provision-plan.mjs',
  ...readdirSync(join(KIT, 'config')).filter((name) => name.endsWith('.example')).map((name) => `config/${name}`)];
const EXECUTABLES = new Set(['deploy.sh', 'host-init.sh', 'host-config.sh', 'host-inspect.sh', 'db-tunnel.sh']);

const fail = (message) => { sayError(`✗ ${message}`); process.exit(1); };
const ok = (message) => say(`✓ ${message}`);

const { values: args } = parseArgs({ options: {
  customer: { type: 'string' }, environment: { type: 'string' }, out: { type: 'string' }, images: { type: 'string' }
} });
if (!args.customer || !args.environment || !args.out) fail('用法：prepare-delivery.mjs --customer <客戶目錄> --environment <環境> --out <空目錄> [--images <tar>]');
if (!/^[a-z0-9][a-z0-9-]*$/.test(args.environment)) fail('environment 只能使用小寫英數與連字號');

const customer = resolve(args.customer);
const out = resolve(args.out);
const readJson = (path) => {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return fail(`無法讀取 JSON：${relative(process.cwd(), path)}`); }
};
const insideCustomer = (path) => {
  const full = resolve(customer, path);
  if (!full.startsWith(customer + '/')) fail(`路徑超出客戶目錄：${path}`);
  if (!existsSync(full)) fail(`找不到 ${relative(process.cwd(), full)}`);
  return full;
};

// ---- Customer files ----
const profilePath = insideCustomer(`deploy/${args.environment}/deploy-profile.json`);
const profile = readJson(profilePath);
if (profile.schemaVersion !== 1) fail('deploy-profile schemaVersion 必須是 1');
const bundlePath = insideCustomer(`provision/${args.environment}.json`);
let bundle;
try { bundle = loadBundle(bundlePath); } catch (error) { fail(error instanceof BundleError ? `bundle 不正確：${error.message}` : String(error)); }
for (const key of ['customerId', 'integrationId', 'hostApp']) {
  if (bundle[key] !== profile.context[key]) fail(`bundle 與 deploy profile 的 ${key} 不同（${bundle[key]} ≠ ${profile.context[key]}）`);
}
const toolIds = (list) => list.map((item) => `${item.key ?? item.name}@${item.version}`).sort();
const operations = toolIds(profile.connector.operations);
const tools = toolIds(bundle.tools.map(({ definition }) => definition));
if (JSON.stringify(operations) !== JSON.stringify(tools)) {
  fail(`deploy profile 的 connector.operations（${operations.join(', ')}）與 bundle 的 Tool（${tools.join(', ')}）不同`);
}
ok(`客戶設定：${bundle.customerId} / ${bundle.integrationId} / ${bundle.hostApp}（${tools.length} 個 Tool）`);

// ---- Output directory ----
if (existsSync(out) && readdirSync(out).length) fail(`輸出目錄必須是空的：${out}`);
mkdirSync(out, { recursive: true });
const written = [];
const place = (source, target, mode) => {
  const destination = join(out, target);
  mkdirSync(dirname(destination), { recursive: true });
  copyFileSync(source, destination);
  if (mode) chmodSync(destination, mode);
  written.push(target);
};
const writeJson = (target, value) => {
  const destination = join(out, target);
  mkdirSync(dirname(destination), { recursive: true });
  writeFileSync(destination, JSON.stringify(value, null, 2) + '\n');
  written.push(target);
};

for (const file of KIT_FILES) place(join(KIT, file), file, EXECUTABLES.has(file) ? 0o755 : undefined);
ok(`deploy-kit ${KIT_VERSION}（${KIT_FILES.length} 個檔案）`);

place(profilePath, 'customer/deploy-profile.json');
const rawBundle = readJson(bundlePath);
writeJson('provision/bundle.json', { ...rawBundle, tools: rawBundle.tools.map((entry) => {
  const source = resolve(dirname(bundlePath), entry.definition);
  const target = `tools/${basename(dirname(source))}/${basename(source)}`;
  place(source, `provision/${target}`);
  return { ...entry, definition: target };
}) });
place(insideCustomer(profile.core.assistantExperience), 'provision/assistant-experience.json');
for (const pack of profile.core.capabilityPacks) place(insideCustomer(pack.source), `packs/${pack.file}`);
// Company scope policies go to the same host directory as the Active Packs (mounted read-only into Core).
const queryScopes = profile.core.queryScopePolicies ?? [];
for (const policy of queryScopes) place(insideCustomer(policy.source), `packs/${policy.file}`);
ok(`provision bundle、${bundle.tools.length} 個 Tool 定義、體驗設定、${profile.core.capabilityPacks.length} 個 Active Pack、${queryScopes.length} 個公司範圍規則`);

if (args.images) {
  const tar = resolve(args.images);
  const sumFile = `${tar}.sha256`;
  if (!existsSync(tar) || !existsSync(sumFile)) fail(`找不到 ${tar} 或 ${sumFile}`);
  const expected = readFileSync(sumFile, 'utf8').trim().split(/\s+/)[0];
  const actual = createHash('sha256').update(readFileSync(tar)).digest('hex');
  if (expected !== actual) fail(`${basename(tar)} 的 sha256 與 ${basename(sumFile)} 不符`);
  place(tar, basename(tar)); place(sumFile, basename(sumFile));
  ok(`映像 ${basename(tar)}（sha256 相符）`);
}

const sha256 = (path) => createHash('sha256').update(readFileSync(join(out, path))).digest('hex');
writeJson('DELIVERY.json', {
  deployKitVersion: KIT_VERSION, customer: basename(customer), environment: args.environment, generatedAt: new Date().toISOString(),
  files: Object.fromEntries(written.filter((file) => statSync(join(out, file)).isFile()).sort().map((file) => [file, sha256(file)]))
});
ok(`交付目錄：${out}`);
say(`\n下一步：把交付目錄的內容放到主機的部署目錄（與 config/、secrets/ 同一層），把 packs/ 的檔案（Active Pack 與公司範圍規則）上傳到 DEMO_CAPABILITY_PACK_DIR，再執行 ./deploy.sh preflight <compose.env>`);
