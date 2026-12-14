#!/usr/bin/env node
'use strict';

const { randomUUID } = module.require('node:crypto');
const { isIP } = module.require('node:net');
const { resolve } = module.require('node:path');

const { readFileSync } = module.require('node:fs');
const { parseEnv } = module.require('node:util');

// The local Customer, Integration and HostApp come from the Bridge deployment that local:start generates from the
// selected customer repo profile (dev/local-assistant/local-customer.mjs), so Gateway trusts exactly that Bridge.
const LOCAL_BRIDGE_ENV = resolve(__dirname, '../../../.local-secrets/connector-local/bridge.env');
const LOCAL_BRIDGE_TRUST = Object.freeze({
  issuer: 'https://bridge-local.example.test',
  audience: 'internal-ai-assistant-local',
  algorithm: 'RS256'
});

function localAuthority({ customerId, integrationId, hostApp }) {
  for (const value of [customerId, integrationId, hostApp]) {
    if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9-]{0,127}$/.test(value)) throw new LocalFeature007ProvisionError();
  }
  return Object.freeze({ customerId, integrationId, hostApp, profileId: `trust-${integrationId}-local-v1`, ...LOCAL_BRIDGE_TRUST });
}

function loadLocalAuthority(path = LOCAL_BRIDGE_ENV) {
  try {
    return localAuthority(JSON.parse(parseEnv(readFileSync(path, 'utf8')).BRIDGE_CONNECTOR_BINDING_CONTEXT_JSON));
  } catch (error) {
    if (error instanceof LocalFeature007ProvisionError) throw error;
    throw new LocalFeature007ProvisionError();
  }
}

const JWKS_PATH = '/.well-known/jwks.json';
const PRIVATE_JWK_FIELDS = Object.freeze(['d', 'p', 'q', 'dp', 'dq', 'qi', 'oth', 'k']);

class LocalFeature007ProvisionError extends Error {
  constructor(code = 'local_feature007_provision_invalid') { super(code); this.name = 'LocalFeature007ProvisionError'; }
}

function parseArguments(args) {
  let jwksUri;
  let verifyOnly = false;
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === '--jwks-uri' && jwksUri === undefined) jwksUri = args[++index];
    else if (args[index] === '--verify-only' && !verifyOnly) verifyOnly = true;
    else throw new LocalFeature007ProvisionError();
  }
  validateJwksUri(jwksUri);
  return Object.freeze({ jwksUri, verifyOnly });
}

async function executeLocalFeature007Provisioning(input) {
  try {
    (input.environmentValidator ?? validateLocalEnvironment)(input.environment);
    validateJwksUri(input.jwksUri, input.environment);
    const authority = input.authority;
    if (!authority) throw new LocalFeature007ProvisionError();
    const dependencies = input.dependencies;
    const report = input.report ?? (() => undefined);
    try {
      dependencies.policy.validate(input.jwksUri);
      report('LOCAL_FEATURE004_JWKS_POLICY', 'PASS');
    } catch (error) {
      report('LOCAL_FEATURE004_JWKS_POLICY', 'FAIL');
      throw error;
    }
    try {
      validatePublicJwks(await dependencies.transport.fetch(input.jwksUri));
      report('LOCAL_FEATURE004_JWKS_RETRIEVAL', 'PASS');
    } catch (error) {
      report('LOCAL_FEATURE004_JWKS_RETRIEVAL', 'FAIL');
      throw error;
    }
    if (input.verifyOnly) return Object.freeze({ verified: true, mutated: false });

    const state = await preflight(dependencies, authority, input.jwksUri);
    if (state.conflict) throw new LocalFeature007ProvisionError('local_feature007_provision_conflict');

    report('LOCAL_FEATURE004_DB_MUTATION_STARTED', 'YES');
    let mutated = false;
    if (!state.customer) {
      await dependencies.client.customer.create({ data: { id: authority.customerId } });
      mutated = true;
    }
    const uuid = input.randomUUID ?? randomUUID;
    const binding = await dependencies.bindingCommand.execute({
      customerId: authority.customerId,
      integrationId: authority.integrationId,
      allowedHostApp: authority.hostApp,
      enabled: true,
      requestId: uuid()
    });
    const profile = await dependencies.profileCommand.execute({
      action: 'create',
      id: authority.profileId,
      integrationId: authority.integrationId,
      expectedIssuer: authority.issuer,
      expectedAudience: authority.audience,
      jwksUri: input.jwksUri,
      algorithm: authority.algorithm,
      enabled: true,
      lifecycle: 'active',
      version: 1,
      replacesProfileId: null,
      requestId: uuid()
    });
    await dependencies.readiness.assertReady();
    mutated = mutated || binding.changed === true || profile.changed === true;
    return Object.freeze({ verified: true, mutated, customerState: 'READY', bindingState: 'READY', profileState: 'READY' });
  } catch (error) {
    if (error instanceof LocalFeature007ProvisionError) throw error;
    throw new LocalFeature007ProvisionError();
  }
}

async function preflight(dependencies, authority, jwksUri) {
  const [customer, binding, profiles, profileById] = await Promise.all([
    dependencies.client.customer.findUnique({ where: { id: authority.customerId } }),
    dependencies.bindingRepository.findByIntegrationId(authority.integrationId),
    dependencies.profileRepository.findByIntegrationId(authority.integrationId),
    typeof dependencies.profileRepository.findById === 'function' ? dependencies.profileRepository.findById(authority.profileId) : Promise.resolve(null)
  ]);
  const bindingConflict = Boolean(binding && (binding.customerId !== authority.customerId || binding.allowedHostApp !== authority.hostApp));
  const profileRecords = [...profiles];
  if (profileById && !profileRecords.some((record) => record.id === profileById.id)) profileRecords.push(profileById);
  const profileConflict = profileRecords.length > 1 || profileRecords.some((record) => !sameProfile(record, authority, jwksUri));
  return { customer, binding, conflict: bindingConflict || profileConflict };
}

function sameProfile(record, authority, jwksUri) {
  return record.id === authority.profileId
    && record.integrationId === authority.integrationId
    && record.expectedIssuer === authority.issuer
    && record.expectedAudience === authority.audience
    && record.algorithm === authority.algorithm
    && record.enabled === true
    && record.lifecycle === 'active'
    && record.version === 1
    && (record.replacesProfileId === null || record.replacesProfileId === undefined)
    && record.jwksUri === jwksUri;
}

function validateLocalEnvironment(environment) {
  if (!environment || environment.NODE_ENV !== 'development') throw new LocalFeature007ProvisionError();
  let database;
  try { database = new URL(environment.DATABASE_URL); } catch { throw new LocalFeature007ProvisionError(); }
  const hostname = database.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!['postgresql:', 'postgres:'].includes(database.protocol)
    || !['localhost', '127.0.0.1', '::1'].includes(hostname)
    || database.pathname !== '/assistant_dev') throw new LocalFeature007ProvisionError();
}

function validateJwksUri(value, environment = process.env) {
  let url;
  try { url = new URL(value); } catch { throw new LocalFeature007ProvisionError(); }
  // The JWKS on this machine (local:start): only with the Gateway's local loopback flag and NODE_ENV=development.
  if (environment.GATEWAY_LOCAL_LOOPBACK_JWKS_ENABLED === 'true' && environment.NODE_ENV === 'development' &&
      url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.port !== '' && url.pathname === JWKS_PATH &&
      !url.username && !url.password && !url.search && !url.hash) return;
  const hostname = url.hostname.toLowerCase().replace(/\.+$/, '').replace(/^\[|\]$/g, '');
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== JWKS_PATH || url.search || url.hash
    || !hostname || hostname === 'localhost' || hostname.endsWith('.localhost') || isIP(hostname)) throw new LocalFeature007ProvisionError();
}

function validatePublicJwks(document) {
  if (!document || typeof document !== 'object' || !Array.isArray(document.keys) || document.keys.length === 0) throw new LocalFeature007ProvisionError();
  for (const key of document.keys) {
    if (!key || typeof key !== 'object' || Array.isArray(key)
      || key.kty !== 'RSA' || key.alg !== 'RS256' || key.use !== 'sig'
      || !nonBlank(key.kid) || !nonBlank(key.n) || !nonBlank(key.e)
      || PRIVATE_JWK_FIELDS.some((field) => Object.prototype.hasOwnProperty.call(key, field))) throw new LocalFeature007ProvisionError();
  }
}

function nonBlank(value) { return typeof value === 'string' && value.trim().length > 0; }

function createRuntimeDependencies(databaseUrl) {
  const dist = resolve(__dirname, '../dist');
  const { GatewayIdentityAuditWriter } = module.require(resolve(dist, 'audit/gateway-identity-audit.writer.js'));
  const { ProvisionIntegrationBindingCommand, ProvisionIntegrationBindingService } = module.require(resolve(dist, 'commands/provision-integration-binding.js'));
  const { ProvisionTrustProfileCommand } = module.require(resolve(dist, 'commands/provision-trust-profile.js'));
  const { createGatewayPrismaClient } = module.require(resolve(dist, 'integration-registry/gateway-prisma-client.factory.js'));
  const { IntegrationBindingRepository } = module.require(resolve(dist, 'integration-registry/integration-binding.repository.js'));
  const { TrustProfileActivationValidator } = module.require(resolve(dist, 'integration-registry/trust-profile-activation.validator.js'));
  const { jwksSourcePolicyFor, localLoopbackJwksEnabled } = module.require(resolve(dist, 'upstream-auth/jwks-source-policy.js'));
  const { TrustProfileRepository } = module.require(resolve(dist, 'integration-registry/trust-profile.repository.js'));
  const { TrustProfileRuntimeReadiness } = module.require(resolve(dist, 'integration-registry/trust-profile-runtime-readiness.service.js'));
  const { HardenedJwksTransport } = module.require(resolve(dist, 'upstream-auth/jwks-transport.adapter.js'));
  const { LocalLoopbackJwksTransport } = module.require(resolve(dist, 'upstream-auth/local-loopback-jwks.transport.js'));
  const client = createGatewayPrismaClient(databaseUrl);
  const bindingRepository = new IntegrationBindingRepository(client);
  const profileRepository = new TrustProfileRepository(client);
  // local:start sets GATEWAY_LOCAL_LOOPBACK_JWKS_ENABLED with NODE_ENV=development: the JWKS on this machine is accepted.
  const policy = jwksSourcePolicyFor(process.env);
  const allowLocalLoopback = localLoopbackJwksEnabled(process.env);
  return {
    client,
    bindingRepository,
    profileRepository,
    bindingCommand: new ProvisionIntegrationBindingCommand(new ProvisionIntegrationBindingService(bindingRepository)),
    profileCommand: new ProvisionTrustProfileCommand({
      repository: profileRepository,
      validator: new TrustProfileActivationValidator({ repository: profileRepository, jwksSourcePolicy: policy }),
      auditWriter: new GatewayIdentityAuditWriter(client),
      invalidation: { invalidate: async () => undefined }
    }),
    readiness: new TrustProfileRuntimeReadiness(profileRepository, policy),
    policy,
    transport: allowLocalLoopback ? new LocalLoopbackJwksTransport(new HardenedJwksTransport()) : new HardenedJwksTransport()
  };
}

async function main() {
  let dependencies;
  const diagnostics = new Map([
    ['LOCAL_FEATURE004_JWKS_POLICY', 'NOT_RUN'],
    ['LOCAL_FEATURE004_JWKS_RETRIEVAL', 'NOT_RUN'],
    ['LOCAL_FEATURE004_DB_MUTATION_STARTED', 'NO']
  ]);
  try {
    const args = parseArguments(process.argv.slice(2));
    validateLocalEnvironment(process.env);
    dependencies = createRuntimeDependencies(process.env.DATABASE_URL);
    const result = await executeLocalFeature007Provisioning({
      ...args,
      authority: loadLocalAuthority(),
      dependencies,
      environment: process.env,
      randomUUID,
      report: (marker, value) => diagnostics.set(marker, value)
    });
    process.stdout.write([
      'LOCAL_BRIDGE_JWKS_HARDENED_RETRIEVAL=PASS',
      `LOCAL_FEATURE004_CUSTOMER_STATE=${args.verifyOnly ? 'NOT_EVALUATED' : result.customerState}`,
      `LOCAL_FEATURE004_BINDING_STATE=${args.verifyOnly ? 'NOT_EVALUATED' : result.bindingState}`,
      `LOCAL_FEATURE004_TRUST_PROFILE_STATE=${args.verifyOnly ? 'NOT_EVALUATED' : result.profileState}`
    ].join('\n') + '\n');
  } catch (error) {
    const conflict = error instanceof LocalFeature007ProvisionError && error.message === 'local_feature007_provision_conflict';
    process.stderr.write(`LOCAL_FEATURE004_PROVISIONING=${conflict ? 'CONFLICT' : 'FAILED'}\n`);
    process.exitCode = 1;
  } finally {
    process.stdout.write([...diagnostics].map(([marker, value]) => `${marker}=${value}`).join('\n') + '\n');
    if (dependencies?.client?.$disconnect) await dependencies.client.$disconnect().catch(() => undefined);
  }
}

module.exports = { localAuthority, loadLocalAuthority, LocalFeature007ProvisionError, parseArguments, executeLocalFeature007Provisioning, validatePublicJwks, createRuntimeDependencies };

if (require.main === module) void main();
