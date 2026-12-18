import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  addChangelogSection, assertVersion, bumpLock, bumpManifest, changelogReady, changelogSection, CHANGELOG_DRAFT_MARKER,
  draftChangelogBody, packFileName
} from '../release-lib.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const NAMES = ['@ideaxpress/connector-runtime-contract', '@ideaxpress/connector-sdk', '@ideaxpress/assistant-cli'];
const PRODUCT_DIRS = ['packages/connector-runtime-contract', 'packages/internal-identity-contract',
  'apps/customer-connector-runtime', 'packages/assistant-cli', 'packages/deploy-kit'];

describe('release versions', () => {
  it('accepts only strict semver', () => {
    for (const version of ['1.0.0', '1.2.3-rc.1', '2.0.0+build.5']) assert.equal(assertVersion(version), version);
    for (const version of ['v1.0.0', '1.0', '01.0.0', '1.0.0-', '', undefined]) assert.throws(() => assertVersion(version));
  });

  it('sets the version and the references to product packages, but keeps file: and other dependencies', () => {
    const next = bumpManifest({
      name: '@ideaxpress/assistant-cli', version: '1.0.0-alpha.0',
      dependencies: { '@ideaxpress/connector-runtime-contract': '^0.1.0', ajv: '^8.18.0' },
      devDependencies: { '@ideaxpress/connector-sdk': 'file:../../apps/customer-connector-runtime' }
    }, NAMES, '1.0.0');
    assert.equal(next.version, '1.0.0');
    assert.deepEqual(next.dependencies, { '@ideaxpress/connector-runtime-contract': '^1.0.0', ajv: '^8.18.0' });
    assert.deepEqual(next.devDependencies, { '@ideaxpress/connector-sdk': 'file:../../apps/customer-connector-runtime' });
  });

  it('updates the same entries inside a package-lock', () => {
    const lock = {
      name: '@ideaxpress/connector-sdk', version: '1.0.0-alpha.0', lockfileVersion: 3,
      packages: {
        '': { name: '@ideaxpress/connector-sdk', version: '1.0.0-alpha.0', dependencies: { '@ideaxpress/connector-runtime-contract': 'file:../../packages/connector-runtime-contract' } },
        '../../packages/connector-runtime-contract': { name: '@ideaxpress/connector-runtime-contract', version: '0.1.0' },
        'node_modules/jose': { version: '5.10.0' }
      }
    };
    const next = bumpLock(lock, NAMES, '1.0.0');
    assert.equal(next.version, '1.0.0');
    assert.equal(next.packages[''].version, '1.0.0');
    assert.equal(next.packages[''].dependencies['@ideaxpress/connector-runtime-contract'], 'file:../../packages/connector-runtime-contract');
    assert.equal(next.packages['../../packages/connector-runtime-contract'].version, '1.0.0');
    assert.deepEqual(next.packages['node_modules/jose'], { version: '5.10.0' });
  });

  it('names packed tarballs the way npm pack does', () => {
    assert.equal(packFileName('@ideaxpress/connector-sdk', '1.0.0'), 'ideaxpress-connector-sdk-1.0.0.tgz');
  });
});

describe('release CHANGELOG', () => {
  it('drafts breaking changes first, then 新增, 修正 and 其他, leaving out docs, tests and chores', () => {
    const body = draftChangelogBody([
      { subject: 'feat(assistant-cli): add offline validate' },
      { subject: 'fix: repair packing on npm 12' },
      { subject: 'refactor!: publish packages under a new scope' },
      { subject: 'feat: change the manifest format', body: 'BREAKING CHANGE: manifests need a version field' },
      { subject: 'docs(017): record Gate 3 pass' },
      { subject: 'test: rewrite the vertical slice' },
      { subject: 'Merge branch main' }
    ]);
    assert.equal(body, [
      CHANGELOG_DRAFT_MARKER, '',
      '### 破壞相容', '', '- publish packages under a new scope', '- change the manifest format', '',
      '### 新增', '', '- assistant-cli：add offline validate', '',
      '### 修正', '', '- repair packing on npm 12'
    ].join('\n'));
    assert.match(draftChangelogBody([{ subject: 'docs: only docs' }]), /請自行描述/);
  });

  it('adds the newest section first and is ready only after the draft marker is removed', () => {
    const first = addChangelogSection('', '1.0.0', '2026-12-02', draftChangelogBody([{ subject: 'feat: 第一個正式版本' }]));
    assert.match(first, /^# CHANGELOG/);
    assert.equal(changelogSection(first, '1.0.0'), `${CHANGELOG_DRAFT_MARKER}\n\n### 新增\n\n- 第一個正式版本`);
    assert.equal(changelogReady(first, '1.0.0'), false);
    const reviewed = first.replace(`${CHANGELOG_DRAFT_MARKER}\n\n`, '');
    assert.equal(changelogReady(reviewed, '1.0.0'), true);
    const second = addChangelogSection(reviewed, '1.1.0', '2026-12-20');
    assert.ok(second.indexOf('## 1.1.0') < second.indexOf('## 1.0.0'));
    assert.equal(changelogSection(second, '1.0.0'), '### 新增\n\n- 第一個正式版本');
    assert.equal(changelogSection(second, '1.0.1'), null);
    assert.throws(() => addChangelogSection(second, '1.0.0', '2026-12-21'), /已有/);
  });
});

describe('release configuration', () => {
  const registry = JSON.parse(readFileSync(join(ROOT, 'packages/deploy-kit/registry.json'), 'utf8'));

  it('publishes every product package to the one configured registry and scope', () => {
    for (const dir of PRODUCT_DIRS) {
      const manifest = JSON.parse(readFileSync(join(ROOT, dir, 'package.json'), 'utf8'));
      assert.equal(manifest.private, undefined, dir);
      assert.equal(manifest.publishConfig?.registry, registry.npm.registry, dir);
      assert.ok(manifest.name.startsWith(`${registry.npm.scope}/`), dir);
      assert.ok(Array.isArray(manifest.files) && manifest.files.length > 0, `${dir} must list its published files`);
    }
  });

  it('keeps the services private', () => {
    for (const dir of ['.', 'apps/gateway', 'apps/identity-bridge']) {
      assert.equal(JSON.parse(readFileSync(join(ROOT, dir, 'package.json'), 'utf8')).private, true, dir);
    }
  });

  it('lists each product image once under the configured registry', () => {
    const names = registry.images.products.map((image) => image.name);
    assert.equal(new Set(names).size, names.length);
    assert.match(registry.images.registry, new RegExp(`^ghcr\\.io/${registry.npm.scope.slice(1)}$`));
  });
});
