#!/usr/bin/env node
// Writes a Connector Runtime env file (docker --env-file format) for one environment of a customer repo, derived
// from deploy/<environment>/deploy-profile.json with the same mapping as packages/deploy-kit/host-config.sh.
// Keys are throwaway public keys: enough for the Runtime to start and report /ready, not to accept calls.
//
//   node scripts/example-connector-env.mjs <customer-repo> <environment> [--integration-dir <dir>] > connector.env
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';

const { positionals, values } = parseArgs({ allowPositionals: true, options: { 'integration-dir': { type: 'string' } } });
const [customerRepo, environment] = positionals;
if (!customerRepo || !environment) {
  process.stderr.write('用法：node scripts/example-connector-env.mjs <customer-repo> <environment> [--integration-dir <dir>]\n');
  process.exit(2);
}
const profile = JSON.parse(readFileSync(join(customerRepo, 'deploy', environment, 'deploy-profile.json'), 'utf8'));
const connector = profile.connector;
const context = Object.fromEntries(['customerId', 'integrationId', 'hostApp', 'connectorInstanceId'].map((key) => [key, profile.context[key]]));
const publicKey = (kid) => {
  const jwk = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ format: 'jwk' });
  return [{ kid, status: 'active', publicJwk: { ...jwk, kid, alg: 'RS256', use: 'sig' } }];
};
const central = { profileKey: connector.centralServiceProfileKey, typ: 'assistant-connector-service+jwt',
  issuer: 'urn:example:ai-assistant:connector', subject: 'ai-assistant-core',
  audience: `urn:assistant:connector:${context.customerId}:${context.integrationId}:${context.hostApp}:${connector.key}:${context.connectorInstanceId}`,
  keyDomain: 'example-connector-central-signing' };
const binding = { profileKey: 'BRIDGE_BINDING_TRANSPORT_V1', typ: 'assistant-connector-binding+jwt', subject: 'ai-assistant-bridge',
  issuer: connector.binding.issuer, audience: connector.binding.audience, keyDomain: connector.binding.keyDomain };
// Inside the image manifests live under /app/integration; a local run points them at the integration directory.
const manifestFiles = values['integration-dir']
  ? connector.manifestFiles.map((file) => join(values['integration-dir'], posix.basename(file)))
  : connector.manifestFiles;

const env = {
  CONNECTOR_RUNTIME_PROCESS_ROLE: 'single-replica',
  CONNECTOR_RUNTIME_CONTEXT_JSON: [context],
  CONNECTOR_CENTRAL_TRUST_KEYS_JSON: [{ kind: 'central-invocation', ...central, trustedContext: context, keys: publicKey(`central-${randomUUID()}`) }],
  CONNECTOR_BINDING_BOOTSTRAP_PROFILES_JSON: [{ kind: 'binding-bootstrap', ...binding, trustedContext: context,
    keys: publicKey(`binding-${randomUUID()}`), providerKey: connector.binding.providerKey }],
  CONNECTOR_REPLAY_CACHE_MAX_ENTRIES: '10000',
  CONNECTOR_BINDING_STORE_MAX_ENTRIES: '4096',
  CONNECTOR_BINDING_SCOPE_MAX_ENTRIES: '64',
  CONNECTOR_BINDING_SWEEP_BATCH_SIZE: '128',
  CONNECTOR_MANIFEST_FILES: manifestFiles,
  CONNECTOR_CREDENTIAL_PROFILES_JSON: connector.credentialProfiles,
  CONNECTOR_UPSTREAMS_JSON: connector.upstreams.map((upstream) => ({ upstreamServiceRef: upstream.upstreamServiceRef,
    origin: `https://${context.customerId}.example`, basePath: upstream.basePath, addressMode: upstream.addressMode, allowedCidrs: [] })),
  ...connector.environment
};
for (const [key, value] of Object.entries(env)) {
  process.stdout.write(`${key}=${typeof value === 'string' ? value : JSON.stringify(value)}\n`);
}
