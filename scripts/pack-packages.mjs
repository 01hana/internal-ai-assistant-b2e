#!/usr/bin/env node
// Packs internal packages as installable tarballs. Inside this repository they depend on each other through
// `file:` paths, which do not resolve once installed elsewhere, so each package is staged with those
// dependencies rewritten to `^<version of the referenced package>` and packed from the staging copy.
//
//   node scripts/pack-packages.mjs <out-dir> <package-dir>...   (package dirs relative to the repository root)
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const [outDir, ...packageDirs] = process.argv.slice(2);
if (!outDir || packageDirs.length === 0) {
  process.stderr.write('用法：node scripts/pack-packages.mjs <out-dir> <package-dir>...\n');
  process.exit(2);
}
const npm = (args, cwd) => execFileSync('npm', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
// `npm pack --json` prints an array of results up to npm 11 and a single result (or one keyed by package) in newer npm.
const packResult = (output) => {
  const parsed = JSON.parse(output);
  const result = Array.isArray(parsed) ? parsed[0]
    : parsed && typeof parsed === 'object' && !('filename' in parsed) ? Object.values(parsed)[0] : parsed;
  if (!result || !Array.isArray(result.files) || typeof result.filename !== 'string') throw new Error('Unrecognized npm pack --json output.');
  return result;
};
const out = resolve(outDir);
mkdirSync(out, { recursive: true });
const staging = mkdtempSync(join(tmpdir(), 'pack-packages-'));
try {
  for (const packageDir of packageDirs) {
    const source = resolve(ROOT, packageDir);
    const stage = join(staging, packageDir.replace(/[\\/]/g, '_'));
    const { files } = packResult(npm(['pack', '--dry-run', '--json', '--ignore-scripts'], source));
    for (const { path } of files) cpSync(join(source, path), join(stage, path));
    const manifest = readJson(join(source, 'package.json'));
    for (const field of ['dependencies', 'peerDependencies', 'optionalDependencies']) {
      for (const [name, spec] of Object.entries(manifest[field] ?? {})) {
        if (typeof spec !== 'string' || !spec.startsWith('file:')) continue;
        manifest[field][name] = `^${readJson(join(source, spec.slice('file:'.length), 'package.json')).version}`;
      }
    }
    delete manifest.devDependencies;
    writeFileSync(join(stage, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    const { filename } = packResult(npm(['pack', '--json', '--ignore-scripts', '--pack-destination', out], stage));
    process.stdout.write(`${join(out, filename)}\n`);
  }
} finally {
  rmSync(staging, { recursive: true, force: true });
}
