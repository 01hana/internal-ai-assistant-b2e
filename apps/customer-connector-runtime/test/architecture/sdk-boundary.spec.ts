import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const PACKAGE_ROOT = join(__dirname, '../..');
/** Example customer integrations use the Runtime only through the published SDK entries; Runtime tests may use internals. */
const EXAMPLES_ROOT = join(PACKAGE_ROOT, '../../examples');
const FORBIDDEN_IMPORT = /from\s+'([^']*\/src\/[^']*|@ideaxpress\/connector-runtime-contract)'|require\('([^']*\/src\/[^']*)'\)/g;

describe('Connector SDK boundary', () => {
  it('exposes only the SDK entry and its testing entry', () => {
    const manifest = JSON.parse(readFileSync(join(PACKAGE_ROOT, 'package.json'), 'utf8')) as { exports: Record<string, unknown> };
    expect(Object.keys(manifest.exports).sort()).toEqual(['.', './package.json', './testing']);
  });

  it('keeps example integrations and their tests off Runtime internals and the contract package', () => {
    const consumers = sourceFiles(EXAMPLES_ROOT);
    expect(consumers.length).toBeGreaterThan(0);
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
