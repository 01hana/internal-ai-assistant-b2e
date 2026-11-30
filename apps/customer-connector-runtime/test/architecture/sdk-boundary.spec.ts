import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const PACKAGE_ROOT = join(__dirname, '../..');
/** Customer integration code and examples: they may use the Runtime only through the published SDK entries. */
const SDK_CONSUMER_ROOTS = ['integrations', '../../examples'].map((path) => join(PACKAGE_ROOT, path));
/** Tests of a customer integration (they import it) follow the same rule; generic Runtime tests may use internals. */
const INTEGRATION_TEST_ROOT = join(PACKAGE_ROOT, 'test/integrations');
const FORBIDDEN_IMPORT = /from\s+'([^']*\/src\/[^']*|@internal-ai-assistant\/connector-runtime-contract)'|require\('([^']*\/src\/[^']*)'\)/g;

describe('Connector SDK boundary', () => {
  it('exposes only the SDK entry and its testing entry', () => {
    const manifest = JSON.parse(readFileSync(join(PACKAGE_ROOT, 'package.json'), 'utf8')) as { exports: Record<string, unknown> };
    expect(Object.keys(manifest.exports).sort()).toEqual(['.', './package.json', './testing']);
  });

  it('keeps integrations, their tests and examples off Runtime internals and the contract package', () => {
    const integrationTests = sourceFiles(INTEGRATION_TEST_ROOT)
      .filter((file) => /from\s+'(\.\.\/)+integrations\//.test(readFileSync(file, 'utf8')));
    expect(integrationTests.length).toBeGreaterThan(0);
    const consumers = [...SDK_CONSUMER_ROOTS.filter(existsSync).flatMap(sourceFiles), ...integrationTests];
    const violations = consumers.flatMap((file) =>
      [...readFileSync(file, 'utf8').matchAll(FORBIDDEN_IMPORT)].map((match) =>
        `${relative(PACKAGE_ROOT, file)}: ${match[1] ?? match[2]}`));
    expect(violations).toEqual([]);
  });
});

function sourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    if (name === 'node_modules' || name === 'dist') return [];
    return statSync(path).isDirectory() ? sourceFiles(path) : [path];
  }).filter((path) => /\.(ts|js|mjs|cjs)$/.test(path));
}
