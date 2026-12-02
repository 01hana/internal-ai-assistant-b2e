#!/usr/bin/env node
// Product release (design D7). Two steps, so the version change is an ordinary commit made by a person:
//
//   node scripts/release.mjs prepare <version>
//     Sets <version> on every product npm package (and their references to each other, and the lock files) and
//     adds a CHANGELOG section drafted from the feat/fix/perf/refactor commits since the previous v* tag.
//     Review the draft, remove its marker line, then commit.
//
//   node scripts/release.mjs publish <version> [--dry-run] [--skip-images]
//     From that clean commit: checks the version is unused everywhere, builds the packages and linux/amd64 images,
//     pushes the images, publishes the npm packages and creates the local tag v<version> (push it yourself).
//     Once anything was pushed or published, a failure voids <version>: release the next version instead.
//     --dry-run builds and packs into .release/<version>/ without contacting a registry, pushing or tagging;
//     --skip-images (dry run only) also skips the Docker builds.
//
// Needs, for publish: git, npm, Docker with buildx, and a token with write:packages for the owner in
// packages/deploy-kit/registry.json, in ~/.npmrc and `docker login ghcr.io` (never in this repository).
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import {
  addChangelogSection, assertVersion, bumpLock, bumpManifest, changelogReady, draftChangelogBody, packFileName
} from './release-lib.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REGISTRY = JSON.parse(readFileSync(join(ROOT, 'packages/deploy-kit/registry.json'), 'utf8'));
const CHANGELOG = join(ROOT, 'docs/release/CHANGELOG.md');
// Publish order: every package after the packages it depends on.
const PACKAGES = [
  { dir: 'packages/connector-runtime-contract', build: ['run', 'build'] },
  { dir: 'packages/internal-identity-contract', build: ['run', 'build'] },
  { dir: 'apps/customer-connector-runtime', build: ['run', 'build:runtime'] },
  { dir: 'packages/assistant-cli', build: ['run', 'build'] },
  { dir: 'packages/deploy-kit', build: null }
];
const DOCKERFILES = {
  core: 'Dockerfile',
  gateway: 'apps/gateway/Dockerfile',
  identityBridge: 'apps/identity-bridge/Dockerfile',
  connectorRuntime: 'apps/customer-connector-runtime/Dockerfile'
};
const LOCK_FILES = ['package-lock.json', 'apps/customer-connector-runtime/package-lock.json',
  'apps/gateway/package-lock.json', 'apps/identity-bridge/package-lock.json'];

const readJson = (path) => JSON.parse(readFileSync(join(ROOT, path), 'utf8'));
const writeJson = (path, value) => writeFileSync(join(ROOT, path), `${JSON.stringify(value, null, 2)}\n`);
const step = (text) => process.stdout.write(`\n== ${text}\n`);
const ok = (text) => process.stdout.write(`✓ ${text}\n`);
class ReleaseError extends Error {}
const fail = (text) => { throw new ReleaseError(text); };
const run = (command, args, options = {}) => execFileSync(command, args, { cwd: ROOT, stdio: 'inherit', ...options });
const capture = (command, args) => spawnSync(command, args, { cwd: ROOT, encoding: 'utf8' });
const manifests = () => PACKAGES.map(({ dir }) => ({ dir, manifest: readJson(`${dir}/package.json`) }));
const imageRef = (image, version) => `${REGISTRY.images.registry}/${image.name}:${version}`;

function prepare(version) {
  if (capture('git', ['rev-parse', '-q', '--verify', `refs/tags/v${version}`]).status === 0) fail(`tag v${version} 已存在`);
  const names = manifests().map(({ manifest }) => manifest.name);
  for (const { dir, manifest } of manifests()) writeJson(`${dir}/package.json`, bumpManifest(manifest, names, version));
  for (const path of LOCK_FILES.filter((file) => existsSync(join(ROOT, file)))) writeJson(path, bumpLock(readJson(path), names, version));
  mkdirSync(dirname(CHANGELOG), { recursive: true });
  const text = existsSync(CHANGELOG) ? readFileSync(CHANGELOG, 'utf8') : '';
  const { since, commits } = commitsSincePreviousRelease();
  const body = since ? draftChangelogBody(commits) : draftChangelogBody([{ subject: 'feat: 第一個正式版本' }]);
  writeFileSync(CHANGELOG, addChangelogSection(text, version, new Date().toISOString().slice(0, 10), body));
  ok(`${names.length} 個套件與 lock 檔設為 ${version}`);
  ok(`docs/release/CHANGELOG.md 新增 ${version} 段落（${since ? `由 ${since} 之後的 ${commits.length} 個 commit 產生草稿` : '第一個版本'}）`);
  process.stdout.write(`\n下一步：檢查 CHANGELOG 的 ${version} 草稿並刪除第一行的草稿標記，檢查 git diff 後 commit，再執行\n  node scripts/release.mjs publish ${version}\n`);
}

/** Commits after the newest v* tag ({ since: null } before the first release). */
function commitsSincePreviousRelease() {
  const previous = capture('git', ['describe', '--tags', '--abbrev=0', '--match', 'v*']);
  if (previous.status !== 0) return { since: null, commits: [] };
  const since = previous.stdout.trim();
  const log = capture('git', ['log', '--no-merges', '--format=%s%x1f%b%x1e', `${since}..HEAD`]);
  if (log.status !== 0) fail(`無法讀取 ${since} 之後的 commit`);
  const commits = log.stdout.split('\x1e').map((entry) => entry.trim()).filter(Boolean)
    .map((entry) => { const [subject, body = ''] = entry.split('\x1f'); return { subject, body }; });
  return { since, commits };
}

function preflight(version, { dryRun }) {
  step('檢查工作區與版本');
  const dirty = capture('git', ['status', '--porcelain']).stdout.trim();
  if (dirty && !dryRun) fail('工作區有未 commit 的變更；發布必須對應一個 commit');
  if (dirty) process.stdout.write('! 工作區有未 commit 的變更（dry run 允許）\n');
  for (const { dir, manifest } of manifests()) {
    if (manifest.version !== version) fail(`${dir} 的版本是 ${manifest.version}，不是 ${version}；先執行 prepare 並 commit`);
    if (manifest.private) fail(`${dir} 標記為 private，無法發布`);
    if (manifest.publishConfig?.registry !== REGISTRY.npm.registry) fail(`${dir} 的 publishConfig.registry 必須是 ${REGISTRY.npm.registry}`);
    if (!manifest.name.startsWith(`${REGISTRY.npm.scope}/`)) fail(`${manifest.name} 不在 ${REGISTRY.npm.scope} scope`);
  }
  if (!existsSync(CHANGELOG) || !changelogReady(readFileSync(CHANGELOG, 'utf8'), version)) fail(`CHANGELOG 的 ${version} 段落不存在或仍是草稿（檢查後刪除草稿標記行）`);
  if (capture('git', ['rev-parse', '-q', '--verify', `refs/tags/v${version}`]).status === 0) fail(`本機已有 tag v${version}`);
  ok(`套件版本、publishConfig 與 CHANGELOG 都是 ${version}`);
  if (dryRun) return;

  step('確認版本尚未發布（tag、npm、映像）');
  const remoteTag = capture('git', ['ls-remote', '--exit-code', '--tags', 'origin', `refs/tags/v${version}`]);
  if (remoteTag.status === 0) fail(`origin 已有 tag v${version}`);
  if (remoteTag.status !== 2) fail(`無法查詢 origin 的 tag：${remoteTag.stderr.trim()}`);
  for (const { manifest } of manifests()) {
    const view = capture('npm', ['view', `${manifest.name}@${version}`, 'version', '--registry', REGISTRY.npm.registry]);
    if (view.status === 0 && view.stdout.trim()) fail(`${manifest.name}@${version} 已發布`);
    if (view.status !== 0 && !/E404|404 Not Found/i.test(view.stderr)) fail(`無法查詢 ${manifest.name}（權杖或網路問題？）：${view.stderr.trim().split('\n')[0]}`);
  }
  for (const image of REGISTRY.images.products) {
    const inspect = capture('docker', ['manifest', 'inspect', imageRef(image, version)]);
    if (inspect.status === 0) fail(`${imageRef(image, version)} 已存在`);
    if (!/manifest unknown|not found/i.test(`${inspect.stderr}${inspect.stdout}`)) fail(`無法查詢 ${imageRef(image, version)}（需先 docker login ghcr.io）：${inspect.stderr.trim().split('\n')[0]}`);
  }
  if (capture('docker', ['buildx', 'version']).status !== 0) fail('找不到 docker buildx');
  ok(`v${version} 尚未在 origin、${REGISTRY.npm.registry} 與 ${REGISTRY.images.registry} 使用`);
}

function buildPackages(version, out) {
  step('建置並打包 npm 套件');
  for (const { dir, build } of PACKAGES) if (build) run('npm', ['--prefix', dir, ...build]);
  rmSync(out, { recursive: true, force: true });
  run('node', ['scripts/pack-packages.mjs', out, ...PACKAGES.map(({ dir }) => dir)]);
  return manifests().map(({ manifest }) => {
    const file = join(out, packFileName(manifest.name, version));
    if (!existsSync(file)) fail(`找不到打包結果 ${file}`);
    return { name: manifest.name, file };
  });
}

function buildImages(version) {
  step(`建置映像（${REGISTRY.images.platform}）`);
  const revision = capture('git', ['rev-parse', 'HEAD']).stdout.trim();
  return REGISTRY.images.products.map((image) => {
    const ref = imageRef(image, version);
    run('docker', ['buildx', 'build', '--platform', REGISTRY.images.platform, '--load',
      '--label', `org.opencontainers.image.version=${version}`, '--label', `org.opencontainers.image.revision=${revision}`,
      '-f', DOCKERFILES[image.key], '-t', ref, '.']);
    const platform = capture('docker', ['image', 'inspect', ref, '--format', '{{.Os}}/{{.Architecture}}']).stdout.trim();
    if (platform !== REGISTRY.images.platform) fail(`${ref} 的平台是 ${platform}`);
    ok(`${ref}（${platform}）`);
    return ref;
  });
}

function publish(version, { dryRun, skipImages }) {
  if (skipImages && !dryRun) fail('--skip-images 只能搭配 --dry-run');
  preflight(version, { dryRun });
  const out = join(ROOT, '.release', version, 'npm');
  const tarballs = buildPackages(version, out);
  const images = skipImages ? [] : buildImages(version);
  if (dryRun) {
    step('Dry run 完成（未推送、未發布、未建立 tag）');
    for (const { file } of tarballs) ok(file);
    for (const ref of images) ok(ref);
    return;
  }
  let published = false;
  try {
    step('推送映像');
    for (const ref of images) { published = true; run('docker', ['push', ref]); ok(ref); }
    step('發布 npm 套件');
    // npm requires an explicit dist-tag for a pre-release, so `npm install <name>` keeps resolving the last release.
    const distTag = version.includes('-') ? ['--tag', 'next'] : [];
    for (const { name, file } of tarballs) {
      published = true;
      run('npm', ['publish', file, '--registry', REGISTRY.npm.registry, ...distTag]);
      ok(`${name}@${version}${distTag.length ? '（dist-tag next）' : ''}`);
    }
  } catch (error) {
    if (published) process.stderr.write(`\n✗ 版本 ${version} 已部分推送，視為作廢：不要補推，修正後改發下一個版本號。\n`);
    throw error;
  }
  step('建立 tag');
  run('git', ['tag', '-a', `v${version}`, '-m', `Release ${version}`]);
  ok(`v${version}`);
  process.stdout.write(`\n發布完成。推送 tag：git push origin v${version}\n套件 tarball 保留在 ${out}（可交付給無法連線 registry 的客戶）。\n`);
}

try {
  const [command, version, ...flags] = process.argv.slice(2);
  const unknown = flags.filter((flag) => !['--dry-run', '--skip-images'].includes(flag));
  if (!['prepare', 'publish'].includes(command) || !version || unknown.length) {
    process.stderr.write('用法：node scripts/release.mjs prepare <version>\n      node scripts/release.mjs publish <version> [--dry-run] [--skip-images]\n');
    process.exit(2);
  }
  assertVersion(version);
  if (command === 'prepare') prepare(version);
  else publish(version, { dryRun: flags.includes('--dry-run'), skipImages: flags.includes('--skip-images') });
} catch (error) {
  process.stderr.write(`\n✗ ${error instanceof ReleaseError ? error.message : error.message ?? error}\n`);
  process.exit(1);
}
