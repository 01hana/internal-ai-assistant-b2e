// Generates the local Connector Runtime, Backend and Identity Bridge configuration for the local customer repo
// (dev/local-assistant/local-customer.mjs). Every customer-specific value comes from its deploy profile, with the
// same mapping as packages/deploy-kit/host-config.sh; keys are local and never leave .local-secrets. The local stack
// runs one customer at a time, so each run rewrites the three files for that customer.
import { createPrivateKey, createPublicKey, generateKeyPairSync } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { loadLocalCustomer } from '../local-assistant/local-customer.mjs';
import { LOCAL_INTEGRATION_DIR, localManifestPaths } from './build-integration.mjs';

const root = resolve(import.meta.dirname, '../..');
const localRoot = join(root, '.local-secrets/connector-local');
const centralKeyPath = join(localRoot, 'central/central-service-private.pem');
const bridgeKeyPath = join(localRoot, 'bridge/bridge-binding-private.pem');
const customer = loadLocalCustomer();
const profileConnector = customer.connector;
const manifestPaths = localManifestPaths(customer);
const overlayEnvironment = readEnvironment(join(root, 'dev/connector-local/.env'));
const localLanIp = overlayEnvironment.LOCAL_LAN_IP;
const runtimeFacadePort = overlayEnvironment.LOCAL_CONNECTOR_RUNTIME_HTTPS_PORT;
const upstreamFacadePort = overlayEnvironment.LOCAL_UPSTREAM_HTTPS_PORT;
if (isIP(localLanIp) !== 4 || localLanIp.startsWith('127.') || !port(runtimeFacadePort) || !port(upstreamFacadePort)) {
  throw new Error('The ignored connector-local .env must contain a non-loopback IPv4 address and valid facade ports.');
}

const context = customer.context;
const connectorKey = profileConnector.key;
const localLanCidr = `${localLanIp}/32`;
const central = Object.freeze({
  profileKey: profileConnector.centralServiceProfileKey,
  typ: 'assistant-connector-service+jwt',
  issuer: 'urn:local-dev:assistant:connector',
  subject: 'local-central-adapter',
  audience: `urn:assistant:connector:${context.customerId}:${context.integrationId}:${context.hostApp}:${connectorKey}:${context.connectorInstanceId}`,
  keyDomain: 'local-connector-central-signing',
  kid: 'local-central-connector-20260919'
});
const bridge = Object.freeze({
  profileKey: 'BRIDGE_BINDING_TRANSPORT_V1',
  typ: 'assistant-connector-binding+jwt',
  issuer: profileConnector.binding.issuer,
  subject: 'local-binding-client',
  audience: profileConnector.binding.audience,
  keyDomain: profileConnector.binding.keyDomain,
  kid: 'local-binding-20260919',
  providerKey: profileConnector.binding.providerKey
});

const centralJwk = ensureKey(centralKeyPath, central.kid);
const bridgeJwk = ensureKey(bridgeKeyPath, bridge.kid);
if (centralJwk.n === bridgeJwk.n) throw new Error('Local Central and Bridge keys must be distinct.');
if (manifestPaths.some((path) => !existsSync(path))) {
  throw new Error('Build the local Connector integration first (node dev/connector-local/build-integration.mjs).');
}

const runtimeEnvironment = {
  LOCAL_DEVELOPMENT: '1',
  LOCAL_CONNECTOR_DIAGNOSTICS: '1',
  CONNECTOR_INTEGRATION_DIR: LOCAL_INTEGRATION_DIR,
  CONNECTOR_RUNTIME_PROCESS_ROLE: 'single-replica',
  CONNECTOR_REPLAY_CACHE_MAX_ENTRIES: '64',
  CONNECTOR_BINDING_STORE_MAX_ENTRIES: '4096',
  CONNECTOR_BINDING_SCOPE_MAX_ENTRIES: '64',
  CONNECTOR_BINDING_SWEEP_BATCH_SIZE: '128',
  CONNECTOR_RUNTIME_CONTEXT_JSON: json([context]),
  CONNECTOR_CENTRAL_TRUST_KEYS_JSON: json([{
    kind: 'central-invocation',
    profileKey: central.profileKey,
    typ: central.typ,
    issuer: central.issuer,
    subject: central.subject,
    audience: central.audience,
    keyDomain: central.keyDomain,
    trustedContext: context,
    keys: [{ kid: central.kid, status: 'active', publicJwk: centralJwk }]
  }]),
  CONNECTOR_BINDING_BOOTSTRAP_PROFILES_JSON: json([{
    kind: 'binding-bootstrap',
    profileKey: bridge.profileKey,
    typ: bridge.typ,
    issuer: bridge.issuer,
    subject: bridge.subject,
    audience: bridge.audience,
    keyDomain: bridge.keyDomain,
    trustedContext: context,
    keys: [{ kid: bridge.kid, status: 'active', publicJwk: bridgeJwk }],
    providerKey: bridge.providerKey
  }]),
  CONNECTOR_CREDENTIAL_PROFILES_JSON: json(profileConnector.credentialProfiles),
  // Every upstream goes through the local HTTPS facade (dev/connector-local/Caddyfile), which forwards to
  // LOCAL_UPSTREAM_TARGET when the developer sets one.
  CONNECTOR_UPSTREAMS_JSON: json(profileConnector.upstreams.map((upstream) => ({
    upstreamServiceRef: upstream.upstreamServiceRef,
    origin: `https://customer-upstream.local.test:${upstreamFacadePort}`,
    basePath: upstream.basePath,
    addressMode: 'allowlisted_networks',
    allowedCidrs: [localLanCidr]
  }))),
  CONNECTOR_MANIFEST_FILES: json(manifestPaths),
  ...profileConnector.environment
};

const backendEnvironment = {
  ASSISTANT_CAPABILITY_PACK_PATHS_JSON: json(customer.capabilityPackPaths),
  ASSISTANT_QUERY_SCOPE_POLICY_PATHS_JSON: json(customer.queryScopePolicyPaths),
  ASSISTANT_PRODUCTIZED_ADAPTER_BINDINGS_JSON: json([{
    version: '1', active: true, ...context, connectorKey,
    operations: profileConnector.operations.map(({ key, version }) => ({ key, version }))
  }]),
  ASSISTANT_CONNECTOR_DEPLOYMENTS_JSON: json([{
    version: '1', ...context, connectorKey, active: true,
    invocationUri: `https://connector-runtime.local.test:${runtimeFacadePort}/v1/connector/invocations`,
    serviceAuthProfileKey: central.profileKey,
    destinationPolicy: { mode: 'allowlisted_networks', allowedCidrs: [localLanCidr] },
    maxRequestBytes: 16384,
    maxResponseBytes: 16384,
    maxTransportMs: 4500
  }]),
  ASSISTANT_CONNECTOR_SERVICE_KEYS_JSON: json([{
    profileKey: central.profileKey,
    typ: central.typ,
    subject: central.subject,
    keyDomain: central.keyDomain,
    keys: [{
      kid: central.kid,
      status: 'active',
      publicJwk: centralJwk,
      privateKeyReference: pathToFileURL(centralKeyPath).toString()
    }]
  }]),
  ASSISTANT_CONNECTOR_SERVICE_ISSUER: central.issuer
};

const bridgeEnvironment = {
  LOCAL_DEVELOPMENT: '1',
  LOCAL_CONNECTOR_DIAGNOSTICS: '1',
  BRIDGE_INTEGRATION_ID: context.integrationId,
  BRIDGE_HOST_APP: context.hostApp,
  BRIDGE_CONNECTOR_BINDING_URI: `https://connector-runtime.local.test:${runtimeFacadePort}/v1/internal/connector-bindings`,
  BRIDGE_CONNECTOR_BINDING_DESTINATION_POLICY: json({ mode: 'allowlisted_networks', allowedCidrs: [localLanCidr] }),
  BRIDGE_CONNECTOR_BINDING_CONTEXT_JSON: json({
    ...context,
    bootstrapProfileKey: bridge.profileKey,
    providerKey: bridge.providerKey
  }),
  BRIDGE_CONNECTOR_BINDING_SERVICE_AUTH_JSON: json({
    profileKey: bridge.profileKey,
    typ: bridge.typ,
    issuer: bridge.issuer,
    subject: bridge.subject,
    audience: bridge.audience,
    keyDomain: bridge.keyDomain,
    keys: [{
      kid: bridge.kid,
      status: 'active',
      publicJwk: bridgeJwk,
      privateKeyReference: pathToFileURL(bridgeKeyPath).toString()
    }]
  }),
  BRIDGE_BINDING_REQUEST_TIMEOUT_MS: '2000'
};

writeEnvironment(join(localRoot, 'runtime.env'), runtimeEnvironment);
writeEnvironment(join(localRoot, 'backend.env'), backendEnvironment);
writeEnvironment(join(localRoot, 'bridge.env'), bridgeEnvironment);

process.stdout.write('Local connector authority files generated without exposing key material.\n');

function ensureKey(path, kid) {
  mkdirSync(dirname(path), { recursive: true });
  if (!existsSync(path)) {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 3072 });
    writeFileSync(path, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600 });
  }
  chmodSync(path, 0o600);
  const privateKey = createPrivateKey(readFileSync(path));
  const jwk = createPublicKey(privateKey).export({ format: 'jwk' });
  if (jwk.kty !== 'RSA' || typeof jwk.n !== 'string' || jwk.e !== 'AQAB') throw new Error('Local RSA key is invalid.');
  return Object.freeze({ kty: 'RSA', kid, alg: 'RS256', use: 'sig', n: jwk.n, e: jwk.e });
}

function writeEnvironment(path, values) {
  const content = `${Object.entries(values).map(([key, value]) => `${key}=${value}`).join('\n')}\n`;
  writeFileSync(path, content, { mode: 0o600 });
  chmodSync(path, 0o600);
}

function readEnvironment(path, optional = false) {
  if (optional && !existsSync(path)) return {};
  const entries = readFileSync(path, 'utf8').split(/\r?\n/).filter((line) => !/^\s*(?:#|$)/.test(line)).map((line) => {
    const separator = line.indexOf('=');
    if (separator < 1) throw new Error('Invalid connector-local .env entry.');
    return [line.slice(0, separator), line.slice(separator + 1)];
  });
  return Object.freeze(Object.fromEntries(entries));
}

function port(value) {
  return typeof value === 'string' && /^\d{1,5}$/.test(value) && Number(value) >= 1 && Number(value) <= 65535;
}

function json(value) { return JSON.stringify(value); }
