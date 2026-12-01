// Builds the local customer repo's Connector integration the way the Connector Runtime base image hosts it: the
// compiled integration, its read-only manifests and its package.json in one directory, resolving
// @internal-ai-assistant/connector-sdk to this repository's Runtime build (run `npm --prefix
// apps/customer-connector-runtime run build` first).
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import process from 'node:process';
import { LocalAssistantError, ROOT } from '../local-assistant/local-lib.mjs';
import { loadLocalCustomer } from '../local-assistant/local-customer.mjs';

export const LOCAL_CONNECTOR_ROOT = join(ROOT, '.local-state/connector-local');
export const LOCAL_INTEGRATION_DIR = join(LOCAL_CONNECTOR_ROOT, 'integration');
const RUNTIME = join(ROOT, 'apps/customer-connector-runtime');

/** Absolute manifest paths inside the integration directory, in deploy-profile order. */
export function localManifestPaths(customer = loadLocalCustomer()) {
  return customer.manifestSources.map((source) => join(LOCAL_INTEGRATION_DIR, basename(source)));
}

export function buildLocalIntegration(customer = loadLocalCustomer()) {
  if (!existsSync(join(RUNTIME, 'dist/src/sdk/index.d.ts'))) {
    throw new LocalAssistantError('CONNECTOR_RUNTIME_UNAVAILABLE', 'Build the Connector Runtime before the local integration.');
  }
  rmSync(LOCAL_INTEGRATION_DIR, { recursive: true, force: true });
  mkdirSync(LOCAL_INTEGRATION_DIR, { recursive: true });
  const tsconfig = join(LOCAL_CONNECTOR_ROOT, 'tsconfig.integration.json');
  writeFileSync(tsconfig, `${JSON.stringify({
    compilerOptions: {
      module: 'commonjs', target: 'ES2022', strict: true, skipLibCheck: true, types: ['node'],
      typeRoots: [join(ROOT, 'node_modules/@types')], rootDir: join(customer.connectorSource, 'src'), outDir: LOCAL_INTEGRATION_DIR,
      paths: { '@internal-ai-assistant/connector-sdk': [join(RUNTIME, 'dist/src/sdk/index.d.ts')] }
    },
    include: [join(customer.connectorSource, 'src/**/*.ts')]
  }, null, 2)}\n`);
  const compiled = spawnSync(process.execPath, [join(ROOT, 'node_modules/typescript/bin/tsc'), '-p', tsconfig], { cwd: ROOT, stdio: 'inherit' });
  if (compiled.status !== 0) throw new LocalAssistantError('CONNECTOR_RUNTIME_UNAVAILABLE', 'The local Connector integration did not compile.');
  for (const [index, source] of customer.manifestSources.entries()) {
    const target = localManifestPaths(customer)[index];
    copyFileSync(source, target);
    chmodSync(target, 0o444);
  }
  const { peerDependencies } = JSON.parse(readFileSync(join(customer.connectorSource, 'package.json'), 'utf8'));
  writeFileSync(join(LOCAL_INTEGRATION_DIR, 'package.json'), `${JSON.stringify({ private: true, peerDependencies }, null, 2)}\n`);
  // Like the base image's /app/node_modules link: the integration resolves the SDK to this repository's Runtime.
  const sdkLink = join(LOCAL_CONNECTOR_ROOT, 'node_modules/@internal-ai-assistant/connector-sdk');
  rmSync(sdkLink, { force: true });
  mkdirSync(join(LOCAL_CONNECTOR_ROOT, 'node_modules/@internal-ai-assistant'), { recursive: true });
  symlinkSync(RUNTIME, sdkLink, 'dir');
  return LOCAL_INTEGRATION_DIR;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.stdout.write(`Local Connector integration built in ${buildLocalIntegration()}\n`);
}
