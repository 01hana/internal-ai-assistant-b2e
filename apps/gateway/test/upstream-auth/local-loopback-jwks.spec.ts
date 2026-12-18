import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { validateGatewayEnvironment } from '../../src/config/gateway-config.service';
import { TrustProfileRuntimeReadiness } from '../../src/integration-registry/trust-profile-runtime-readiness.service';
import {
  isLocalLoopbackJwksUri,
  jwksSourcePolicyFor,
  LocalLoopbackJwksSourceRegistrationPolicy,
  localLoopbackJwksEnabled,
  ProductionJwksSourceRegistrationPolicy
} from '../../src/upstream-auth/jwks-source-policy';
import { HardenedJwksTransport } from '../../src/upstream-auth/jwks-transport.adapter';
import { LocalLoopbackJwksTransport } from '../../src/upstream-auth/local-loopback-jwks.transport';

// Local development only (npm run local:start): the Gateway reads the JWKS on this machine instead of a public tunnel.
const LOOPBACK = 'http://127.0.0.1:3110/.well-known/jwks.json';
const document = { keys: [{ kty: 'RSA', kid: 'bridge-local', alg: 'RS256', use: 'sig', n: 'abc', e: 'AQAB' }] };

describe('Local loopback JWKS (local development only)', () => {
  it('is off unless explicitly enabled, and never accepted outside development or test', () => {
    expect(localLoopbackJwksEnabled({ NODE_ENV: 'development' })).toBe(false);
    expect(localLoopbackJwksEnabled({ NODE_ENV: 'development', GATEWAY_LOCAL_LOOPBACK_JWKS_ENABLED: 'false' })).toBe(false);
    expect(localLoopbackJwksEnabled({ NODE_ENV: 'development', GATEWAY_LOCAL_LOOPBACK_JWKS_ENABLED: 'true' })).toBe(true);
    expect(localLoopbackJwksEnabled({ NODE_ENV: 'test', GATEWAY_LOCAL_LOOPBACK_JWKS_ENABLED: 'true' })).toBe(true);
    for (const environment of [{ NODE_ENV: 'production' }, {}, { NODE_ENV: 'staging' }]) {
      expect(() => localLoopbackJwksEnabled({ ...environment, GATEWAY_LOCAL_LOOPBACK_JWKS_ENABLED: 'true' })).toThrow();
    }
    expect(() => localLoopbackJwksEnabled({ NODE_ENV: 'development', GATEWAY_LOCAL_LOOPBACK_JWKS_ENABLED: 'yes' })).toThrow();
  });

  it('refuses to start the Gateway when the flag is set in production', () => {
    const base = {
      GATEWAY_INTERNAL_JWT_ISSUER: 'http://gateway.test', GATEWAY_INTERNAL_JWT_AUDIENCE: 'internal-audience',
      GATEWAY_PUBLIC_JWKS_URL: 'http://gateway.test/.well-known/jwks.json', GATEWAY_UPSTREAM_JWT_CLOCK_TOLERANCE_SECONDS: '0',
      GATEWAY_INTERNAL_JWT_TTL_SECONDS: '300', GATEWAY_BACKEND_BASE_URL: 'http://backend.test',
      GATEWAY_SIGNING_KEY_REFERENCE: 'key-reference', GATEWAY_ALLOWED_ORIGINS: 'http://localhost:3001', GATEWAY_PORT: '4000'
    };
    expect(validateGatewayEnvironment({ ...base, NODE_ENV: 'production' }).localLoopbackJwksEnabled).toBe(false);
    expect(validateGatewayEnvironment({ ...base, NODE_ENV: 'development', GATEWAY_LOCAL_LOOPBACK_JWKS_ENABLED: 'true' })
      .localLoopbackJwksEnabled).toBe(true);
    expect(() => validateGatewayEnvironment({ ...base, NODE_ENV: 'production', GATEWAY_LOCAL_LOOPBACK_JWKS_ENABLED: 'true' }))
      .toThrow('Invalid Gateway configuration.');
  });

  it('accepts exactly http://127.0.0.1:<port>, and keeps every production rule for other sources', () => {
    expect(isLocalLoopbackJwksUri(LOOPBACK)).toBe(true);
    for (const value of ['http://127.0.0.1/.well-known/jwks.json', 'http://localhost:3110/.well-known/jwks.json',
      'http://10.0.0.5:3110/.well-known/jwks.json', 'http://192.168.0.2:3110/jwks', 'https://127.0.0.1:3110/jwks',
      'http://user:pass@127.0.0.1:3110/jwks', `${LOOPBACK}?x=1`, `${LOOPBACK}#x`, 'http://[::1]:3110/jwks']) {
      expect(isLocalLoopbackJwksUri(value)).toBe(false);
    }
    const local = new LocalLoopbackJwksSourceRegistrationPolicy();
    expect(() => local.validate(LOOPBACK)).not.toThrow();
    expect(() => local.validate('https://issuer.example.test/jwks')).not.toThrow();
    for (const value of ['http://10.0.0.5:3110/jwks', 'https://localhost/jwks', 'http://issuer.example.test/jwks']) {
      expect(() => local.validate(value)).toThrow();
    }
    expect(() => new ProductionJwksSourceRegistrationPolicy().validate(LOOPBACK)).toThrow();
    expect(jwksSourcePolicyFor({ NODE_ENV: 'development' })).toBeInstanceOf(ProductionJwksSourceRegistrationPolicy);
    expect(jwksSourcePolicyFor({ NODE_ENV: 'development', GATEWAY_LOCAL_LOOPBACK_JWKS_ENABLED: 'true' }))
      .toBeInstanceOf(LocalLoopbackJwksSourceRegistrationPolicy);
  });

  describe('transport', () => {
    let server: Server;
    let uri: string;
    beforeAll(async () => {
      server = createServer((_request, response) => {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify(document));
      });
      await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
      uri = `http://127.0.0.1:${(server.address() as AddressInfo).port}/.well-known/jwks.json`;
    });
    afterAll(async () => { await new Promise((done) => server.close(done)); });

    it('reads the JWKS on this machine only through the local wrapper', async () => {
      await expect(new LocalLoopbackJwksTransport(new HardenedJwksTransport()).fetch(uri)).resolves.toEqual(document);
      await expect(new HardenedJwksTransport().fetch(uri)).rejects.toThrow('JWKS retrieval cannot be completed.');
    });

    it('keeps the response checks on the loopback path', async () => {
      const response = (statusCode: number, type: string, body: string) => async () =>
        ({ statusCode, headers: { 'content-type': type }, body: (async function* () { yield Buffer.from(body); })() });
      const transport = (request: ReturnType<typeof response>) => new LocalLoopbackJwksTransport(new HardenedJwksTransport(), { request });
      await expect(transport(response(500, 'application/json', JSON.stringify(document))).fetch(LOOPBACK)).rejects.toThrow();
      await expect(transport(response(200, 'text/html', JSON.stringify(document))).fetch(LOOPBACK)).rejects.toThrow();
      await expect(transport(response(200, 'application/json', '{"keys":[]}')).fetch(LOOPBACK)).rejects.toThrow();
      await expect(transport(response(200, 'application/json', 'x'.repeat(300 * 1024))).fetch(LOOPBACK)).rejects.toThrow();
    });

    it('sends every other source, including other private addresses, to the hardened transport unchanged', async () => {
      const request = jest.fn();
      const hardened = { fetch: jest.fn(async () => { throw new Error('hardened'); }) };
      const transport = new LocalLoopbackJwksTransport(hardened, { request });
      for (const value of ['http://10.0.0.5:3110/.well-known/jwks.json', 'http://localhost:3110/.well-known/jwks.json', 'https://issuer.example.test/jwks']) {
        await expect(transport.fetch(value)).rejects.toThrow('hardened');
      }
      expect(hardened.fetch).toHaveBeenCalledTimes(3);
      expect(request).not.toHaveBeenCalled();
    });
  });

  it('treats a loopback profile as ready only with the local policy', async () => {
    const profiles = [{ id: 'profile-a', integrationId: 'integration-a', expectedIssuer: 'https://issuer.example.test', expectedAudience: 'gateway',
      jwksUri: LOOPBACK, algorithm: 'RS256', enabled: true, lifecycle: 'active', version: 1, replacesProfileId: null }];
    const repository = { findEnabledActiveProfiles: jest.fn(async () => profiles) };
    await expect(new TrustProfileRuntimeReadiness(repository as never).assertReady()).rejects.toThrow();
    await expect(new TrustProfileRuntimeReadiness(repository as never, new LocalLoopbackJwksSourceRegistrationPolicy()).assertReady())
      .resolves.toBeUndefined();
  });

  it('lets the local provisioning tool accept the loopback JWKS only with the flag in development', () => {
    const tool = require(resolve(__dirname, '../../scripts/local-feature007-provision.cjs')) as {
      parseArguments: (args: readonly string[]) => unknown;
    };
    const previous = { ...process.env };
    try {
      process.env.NODE_ENV = 'development';
      delete process.env.GATEWAY_LOCAL_LOOPBACK_JWKS_ENABLED;
      expect(() => tool.parseArguments(['--jwks-uri', LOOPBACK])).toThrow('local_feature007_provision_invalid');
      process.env.GATEWAY_LOCAL_LOOPBACK_JWKS_ENABLED = 'true';
      expect(tool.parseArguments(['--jwks-uri', LOOPBACK])).toEqual({ jwksUri: LOOPBACK, verifyOnly: false });
      expect(() => tool.parseArguments(['--jwks-uri', 'http://127.0.0.1:3110/health'])).toThrow('local_feature007_provision_invalid');
      process.env.NODE_ENV = 'production';
      expect(() => tool.parseArguments(['--jwks-uri', LOOPBACK])).toThrow('local_feature007_provision_invalid');
    } finally {
      process.env = previous;
    }
  });
});
