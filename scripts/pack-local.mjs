#!/usr/bin/env node
// Builds and packs the Connector contract and SDK from this working copy, for trying unreleased changes in a
// customer's Connector before a release. Both are always packed together: the SDK depends on the contract, and an
// SDK installed beside an older contract fails on whatever the newer contract added.
//
//   npm run pack:local                 → .release/local/*.tgz and the install command for a customer's connector/
import { execFileSync } from 'node:child_process';
import { readdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, '.release/local');
const PACKAGES = [
  { dir: 'packages/connector-runtime-contract', build: ['run', 'build'] },
  { dir: 'apps/customer-connector-runtime', build: ['run', 'build:runtime'] }
];
const run = (command, args, cwd = ROOT) => execFileSync(command, args, { cwd, stdio: 'inherit' });

for (const { dir, build } of PACKAGES) {
  process.stdout.write(`\n== 建置 ${dir}\n`);
  run('npm', build, join(ROOT, dir));
}
rmSync(OUT, { recursive: true, force: true });
process.stdout.write('\n== 打包\n');
run('node', [join(ROOT, 'scripts/pack-packages.mjs'), OUT, ...PACKAGES.map(({ dir }) => dir)]);

const tarballs = readdirSync(OUT).filter((name) => name.endsWith('.tgz')).map((name) => JSON.stringify(join(OUT, name)));
process.stdout.write(`\n在客戶的 connector 資料夾安裝（--no-save 不會改動 package.json 與 lock 檔；改回正式版本時執行 npm ci）：\n` +
  `  npm install --no-save ${tarballs.join(' ')}\n`);
