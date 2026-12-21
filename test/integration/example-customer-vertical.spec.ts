import { generateKeyPairSync } from 'node:crypto';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, request as httpsRequest } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { Test } from '@nestjs/testing';
import request = require('supertest');
import { CustomerConnectorRuntimeModule } from '../../apps/customer-connector-runtime/src/customer-connector-runtime.module';
import { UpstreamExecutionService } from '../../apps/customer-connector-runtime/src/upstream/upstream-execution.service';
import { ConnectorDestinationPolicy } from '../../apps/customer-connector-runtime/src/upstream/connector-destination-policy';
import { SafeUpstreamHttpClient } from '../../apps/customer-connector-runtime/src/upstream/safe-upstream-http-client';
import { RuntimeReadinessRegistry } from '../../apps/customer-connector-runtime/src/health/readiness.service';
import { createEphemeralTlsTestFixture, type EphemeralTlsTestFixture } from '../../apps/customer-connector-runtime/test/fixtures/ephemeral-tls-test-fixture';
import { BridgeModule } from '../../apps/identity-bridge/src/bridge.module';
import { BridgeConfigService, BRIDGE_ENVIRONMENT } from '../../apps/identity-bridge/src/config/bridge-config.service';
import { ConnectorBindingClient } from '../../apps/identity-bridge/src/connector-binding/connector-binding.client';
import { MenuDetailTransport } from '../../apps/identity-bridge/src/idx/transport/menu-detail.transport';
import { bindingEnvironment } from '../../apps/identity-bridge/test/connector-binding/binding-fixtures';
import { menu, node, response as menuDetailResponse } from '../../apps/identity-bridge/test/fixtures/idx-semantic.vectors';
import { createIntegration as createExampleIntegration } from '../../examples/customer-company-x/connector/src';
import { seedCoreData } from '../../scripts/seed';
import { ProductizedBusinessConnectorTransportService } from '../../src/connectors/productized-business/productized-business-connector.module';
import { createPrismaClient } from '../../src/prisma/prisma-client.factory';
import { dateRangeBounds } from '../../src/capabilities/capability-parameter-values';
import {
  exampleAdapterBinding, exampleConnectorDeployment, exampleContext, exampleManifestPaths, examplePackPaths, exampleProfile,
  provisionExampleCustomer
} from '../support/example-customer.fixture';
import { createGatewayBackendTrustChainHarness } from '../support/gateway-backend-trust-chain-harness';
import { createGatewayUpstreamTestAuthority } from '../support/gateway-upstream-test-authority';
import { parseSseResponse } from '../support/us1-test-app.helper';

// A customer built from the company-x repo example, end to end with production classes: Identity Bridge admission
// (IDX menu projection, Connector binding), Gateway, Core capability resolution, the example's own Connector
// integration on the Runtime, its manifest and Tool Result Policy, Evidence and SSE. Origin: design appendix A.
const TOOL_KEY = 'company-x.inventory.low-stock';
const INVENTORY_MENU = 'COMPANY_X_INVENTORY';
const CENTRAL_KEY_DOMAIN = 'example-connector-central-signing';
let tlsFixture: EphemeralTlsTestFixture;

describe('company-x customer repo example vertical slice', () => {
  beforeAll(async () => { tlsFixture = await createEphemeralTlsTestFixture(); });
  afterAll(async () => { await tlsFixture.dispose(); });

  it('answers through Bridge admission, capability resolution, the example Connector, projection, Evidence and SSE', async () => {
    const context = exampleContext();
    const profile = exampleProfile();
    const upstreamRequests: Array<Readonly<{ method?: string; url?: string; apiKey?: string; authorization?: string }>> = [];
    const nativeAccessToken = unsignedNativeJwt({
      exp: 4_102_444_800,
      sub: 'actor-shared', UUID_User: 'actor-shared', UUID_Company: 'org-shared', UUID_Entry: 'configured-entry'
    });
    const upstream = createServer({ cert: tlsFixture.certificate, key: tlsFixture.privateKey }, (incoming, response) => {
      const url = new URL(incoming.url ?? '/', 'https://upstream.test');
      upstreamRequests.push(Object.freeze({
        method: incoming.method, url: incoming.url,
        apiKey: typeof incoming.headers['x-api-key'] === 'string' ? incoming.headers['x-api-key'] : undefined,
        authorization: typeof incoming.headers.authorization === 'string' ? incoming.headers.authorization : undefined
      }));
      response.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'identity' });
      if (url.pathname.endsWith('/inventory/reorders')) {
        // Feature 018 D8: 12 rows for a period; more rows than the manifest accepts for one order number.
        const count = url.searchParams.get('order_no') === 'RO-9999' ? 600 : 12;
        response.end(JSON.stringify({ code: 0, total: count, data: Array.from({ length: count }, (_, index) => ({
          orderNo: `RO-${1000 + index}`, sku: `SKU-${index}`, status: index < 9 ? 'shipped' : 'pending',
          arrivalDate: url.searchParams.get('arrival_to') ?? '2026-12-31', quantity: index, supplierNote: 'internal-note' })) }));
        return;
      }
      response.end(JSON.stringify({ code: 0, lowStockItems: url.searchParams.get('warehouse') === 'south' ? 4 : 7 }));
    });
    await listen(upstream);

    const bridgeBase = bindingEnvironment({
      contextOverride: {
        customerId: context.customerId, integrationId: context.integrationId, hostApp: context.hostApp,
        connectorInstanceId: context.connectorInstanceId, providerKey: profile.connector.binding.providerKey
      },
      override: { BRIDGE_INTEGRATION_ID: context.integrationId, BRIDGE_HOST_APP: context.hostApp }
    });
    const bridgeInitial = new BridgeConfigService(bridgeBase).configuration.connectorBinding!;
    const bridgeIdentityPair = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const bridgeIdentityJwk = Object.freeze({
      ...bridgeIdentityPair.publicKey.export({ format: 'jwk' }), kid: 'example-bridge-identity', alg: 'RS256', use: 'sig'
    });
    const bridgeSigningDirectory = mkdtempSync(join(tmpdir(), 'example-bridge-'));
    const bridgePrivateKeyPath = join(bridgeSigningDirectory, 'active.pem');
    writeFileSync(bridgePrivateKeyPath, bridgeIdentityPair.privateKey.export({ format: 'pem', type: 'pkcs8' }));
    const upstreamAuthority = await createGatewayUpstreamTestAuthority({
      signing: { privateKey: bridgeIdentityPair.privateKey, publicKey: bridgeIdentityPair.publicKey, kid: 'example-bridge-identity' }
    });
    const centralPair = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const centralJwk = Object.freeze({
      ...centralPair.publicKey.export({ format: 'jwk' }), kid: 'example-central', alg: 'RS256', use: 'sig'
    });
    const integration = createExampleIntegration({});
    // As in the image: read-only manifests next to the integration.
    const manifestDirectory = mkdtempSync(join(tmpdir(), 'example-manifest-'));
    const mountedManifestPaths = exampleManifestPaths().map((source) => {
      const mounted = join(manifestDirectory, basename(source));
      writeFileSync(mounted, readFileSync(source, 'utf8'));
      chmodSync(mounted, 0o444);
      return mounted;
    });
    const runtimeEnvironment = runtimeEnvironmentFor(bridgeInitial, centralJwk, integration, (upstream.address() as AddressInfo).port, mountedManifestPaths);
    const runtimeModule = await Test.createTestingModule({
      imports: [CustomerConnectorRuntimeModule.forEnvironment(runtimeEnvironment, integration.bootstrapProviders, {
        credentialProviders: integration.credentialProviders,
        credentialStrategies: integration.credentialStrategies
      })]
    })
      .overrideProvider(UpstreamExecutionService)
      .useValue(new UpstreamExecutionService(
        new ConnectorDestinationPolicy(JSON.parse(String(runtimeEnvironment.CONNECTOR_UPSTREAMS_JSON)), 'test'),
        new SafeUpstreamHttpClient((options, callback) => httpsRequest({ ...options, ca: tlsFixture.certificate }, callback)),
        async () => [{ address: '127.0.0.1', family: 4 }]
      ))
      .compile();
    const runtimeApp = runtimeModule.createNestApplication({ bodyParser: false });
    await runtimeApp.init();
    const runtimeReadiness = runtimeModule.get(RuntimeReadinessRegistry);
    runtimeReadiness.setReady('upstream', true);
    runtimeReadiness.setReady('invocationRoute', true);
    const runtimeServer = createServer({ cert: tlsFixture.certificate, key: tlsFixture.privateKey }, runtimeApp.getHttpAdapter().getInstance());
    await listen(runtimeServer);

    const bridgeEnvironment = {
      ...bridgeBase,
      BRIDGE_ISSUER: upstreamAuthority.issuer,
      BRIDGE_AUDIENCE: upstreamAuthority.audience,
      BRIDGE_JWKS_PUBLIC_URI: upstreamAuthority.jwksUri,
      BRIDGE_SIGNING_KEYS: JSON.stringify([{
        kid: 'example-bridge-identity', status: 'active', publicJwk: bridgeIdentityJwk,
        keyReference: `file://${bridgePrivateKeyPath}`
      }]),
      BRIDGE_CONNECTOR_BINDING_URI: `https://${tlsFixture.hostname}:${(runtimeServer.address() as AddressInfo).port}/v1/internal/connector-bindings`
    };
    const bridgeConfig = new BridgeConfigService(bridgeEnvironment);
    const bridgeBindingClient = new ConnectorBindingClient(bridgeConfig, {
      allowTestLoopbackTls: true,
      resolver: async () => [{ address: '127.0.0.1', family: 4 }],
      requestFactory: (options, callback) => httpsRequest({ ...options, ca: tlsFixture.certificate }, callback)
    });
    const bridgeModule = await Test.createTestingModule({ imports: [BridgeModule] })
      .overrideProvider(BRIDGE_ENVIRONMENT)
      .useValue(bridgeEnvironment)
      .overrideProvider(MenuDetailTransport)
      .useValue({ execute: jest.fn(async (token: string) => {
        if (token !== nativeAccessToken) throw new Error('Unexpected synthetic native token.');
        return {
          body: menuDetailResponse([
            menu({ MenuID: INVENTORY_MENU, Category: '庫存', MenuNode: [node({ MenuName: '庫存總覽', ProgramPath: '/inventory' })] })
          ])
        };
      }) })
      .overrideProvider(ConnectorBindingClient)
      .useValue(bridgeBindingClient)
      .compile();
    const bridge = bridgeModule.createNestApplication();
    await bridge.init();
    const signingDirectory = mkdtempSync(join(tmpdir(), 'example-central-'));
    const privateKeyPath = join(signingDirectory, 'active.pem');
    writeFileSync(privateKeyPath, centralPair.privateKey.export({ format: 'pem', type: 'pkcs8' }));
    const centralTransport = new ProductizedBusinessConnectorTransportService({
      environment: centralEnvironment(privateKeyPath, centralJwk, (runtimeServer.address() as AddressInfo).port),
      allowTestLoopbackTls: true,
      resolver: async () => [{ address: '127.0.0.1', family: 4 }],
      requestFactory: (options, callback) => httpsRequest({ ...options, ca: tlsFixture.certificate }, callback)
    });
    const gateway = await createGatewayBackendTrustChainHarness({
      label: 'example-customer-vertical',
      bindings: [{ customerId: context.customerId, integrationId: context.integrationId, allowedHostApp: context.hostApp }],
      upstreamAuthority,
      backend: {
        environment: {
          ...centralEnvironment(privateKeyPath, centralJwk, (runtimeServer.address() as AddressInfo).port),
          ASSISTANT_LLM_TOOL_SELECTION_ENABLED: 'false',
          ASSISTANT_CAPABILITY_PACK_PATHS_JSON: JSON.stringify(examplePackPaths()),
          ASSISTANT_PRODUCTIZED_ADAPTER_BINDINGS_JSON: JSON.stringify([exampleAdapterBinding()])
        },
        transport: centralTransport,
        setupDatabase: async ({ databaseUrl }) => {
          const prisma = createPrismaClient(databaseUrl);
          try {
            await seedCoreData(prisma);
            await provisionExampleCustomer(prisma);
          } finally {
            await prisma.$disconnect();
          }
        }
      }
    });
    const { LlmExecutionService } = await import('../../src/llm/llm-execution.service');
    jest.spyOn(gateway.backend.get(LlmExecutionService, { strict: false }), 'streamAnswer').mockImplementation(async function* (input) {
      const facts = input.messages.find((message) => message.role === 'tool')?.content ?? '';
      // Feature 018 D5: the fact arrives by its label from the example Tool definition.
      const reorders = /符合條件的補貨單：(\d+)/.exec(facts)?.[1];
      const firstOrder = /1\. 補貨單號 (RO-\d+)，品號 [^，]+，狀態 (\S+?)，/.exec(facts);
      const count = /低於安全庫存的品項數：(\d+)/.exec(facts)?.[1] ?? 'unknown';
      yield { type: 'text_delta', text: reorders
        ? `符合條件的補貨單有 ${reorders} 張，第一張是 ${firstOrder?.[1]}（${firstOrder?.[2]}）。`
        : `核准證據顯示低於安全庫存的品項有 ${count} 項。` };
      yield { type: 'completed', finishReason: 'stop', metadata: { provider: 'test', model: 'example-fixture', fallbackUsed: false } };
    });

    const ask = async (sessionId: string, requestId: string, message: string, accessToken: string, connectorContextRef: string) =>
      request(gateway.gateway.getHttpServer())
        .post(`/api/v1/assistant/sessions/${sessionId}/messages`)
        .set('authorization', `Bearer ${accessToken}`)
        .set('x-request-id', requestId)
        .send({ message, pageContext: { module: 'inventory', connectorContextRef } });

    try {
      const exchange = await request(bridge.getHttpServer())
        .post('/identity/exchange')
        .set('authorization', `Bearer ${nativeAccessToken}`)
        .set('x-request-id', 'req-example-bridge-exchange')
        .send({});

      expect(exchange.status).toBe(200);
      expect(exchange.body).toEqual(expect.objectContaining({
        accessToken: expect.any(String), tokenType: 'Bearer', expiresIn: 300,
        connectorContextRef: expect.stringMatching(/^ccr_[A-Za-z0-9_-]{1,128}$/), connectorContextExpiresIn: expect.any(Number)
      }));
      expect(bridgeModule.get(MenuDetailTransport).execute).toHaveBeenCalledWith(nativeAccessToken);
      const { accessToken, connectorContextRef } = exchange.body as { accessToken: string; connectorContextRef: string };
      const session = await request(gateway.gateway.getHttpServer())
        .post('/api/v1/assistant/sessions')
        .set('authorization', `Bearer ${accessToken}`)
        .set('x-request-id', 'req-example-gateway-session')
        .send({ pageContext: { module: 'inventory' } });
      expect(session.status).toBe(201);
      expect(session.body).toEqual(expect.objectContaining({
        requestId: 'req-example-gateway-session', data: { sessionId: expect.any(String), status: 'active',
          // Feature 013 FR-004: additive opening; this harness loads no experience configuration.
          opening: { configVersion: null, greeting: expect.any(String), quickReplies: [] } }
      }));
      const sessionId = session.body.data.sessionId as string;

      const response = await ask(sessionId, 'req-example-north', '北倉有幾個品項低於安全庫存？', accessToken, connectorContextRef);
      expect(response.status).toBe(200);
      const events = parseSseResponse(response.text);
      expect(events.map(({ event }) => event)).toEqual([
        // Feature 019: the model's opening, then the server's data block, each as its own delta.
        'tool_call_started', 'tool_call_completed', 'evidence_attached', 'answer_delta', 'answer_delta', 'final'
      ]);
      // The example's credential strategy sends the bound user's token as X-Api-Key, never as Authorization.
      expect(upstreamRequests).toEqual([{
        method: 'GET', url: '/company-x-api/inventory/low-stock?warehouse=north', apiKey: nativeAccessToken, authorization: undefined
      }]);
      expect(events.at(-1)?.data?.data).toEqual(expect.objectContaining({ answerDecision: 'answered', answer: expect.any(String) }));
      expect(events.at(-1)?.data?.data.answer).toContain('7');

      const southSession = await request(gateway.gateway.getHttpServer())
        .post('/api/v1/assistant/sessions')
        .set('authorization', `Bearer ${accessToken}`)
        .set('x-request-id', 'req-example-south-session')
        .send({ pageContext: { module: 'inventory' } });
      expect(southSession.status).toBe(201);
      const south = await ask(southSession.body.data.sessionId, 'req-example-south', '南倉的低庫存品項有多少？', accessToken, connectorContextRef);
      expect(south.status).toBe(200);
      const southEvents = parseSseResponse(south.text);
      expect(southEvents.map(({ event }) => event)).toEqual([
        // Feature 019: the model's opening, then the server's data block, each as its own delta.
        'tool_call_started', 'tool_call_completed', 'evidence_attached', 'answer_delta', 'answer_delta', 'final'
      ]);
      expect(upstreamRequests.at(-1)).toEqual({
        method: 'GET', url: '/company-x-api/inventory/low-stock?warehouse=south', apiKey: nativeAccessToken, authorization: undefined
      });
      expect(southEvents.at(-1)?.data?.data.answer).toContain('4');

      // Feature 018 D8–D10: a list question with a period, one without any condition, and one too large to summarize.
      const nextWeek = dateRangeBounds('next_week', new Date())!;
      const listSession = await request(gateway.gateway.getHttpServer())
        .post('/api/v1/assistant/sessions')
        .set('authorization', `Bearer ${accessToken}`)
        .set('x-request-id', 'req-example-list-session')
        .send({ pageContext: { module: 'inventory' } });
      const listSessionId = listSession.body.data.sessionId as string;
      const list = await ask(listSessionId, 'req-example-list', '下週會到貨的補貨單有哪些？', accessToken, connectorContextRef);
      expect(list.status).toBe(200);
      const listEvents = parseSseResponse(list.text);
      expect(listEvents.map(({ event }) => event)).toEqual([
        // Feature 019: the model's opening, then the server's data block, each as its own delta.
        'tool_call_started', 'tool_call_completed', 'evidence_attached', 'answer_delta', 'answer_delta', 'final'
      ]);
      expect(upstreamRequests.at(-1)).toEqual({ method: 'GET', apiKey: nativeAccessToken, authorization: undefined,
        url: `/company-x-api/inventory/reorders?arrival_from=${nextWeek.start}&arrival_to=${nextWeek.end}` });
      expect(listEvents.at(-1)?.data?.data).toEqual(expect.objectContaining({ answerDecision: 'answered' }));
      expect(listEvents.at(-1)?.data?.data.answer).toContain('符合條件的補貨單有 12 張，第一張是 RO-1000（已出貨）');
      expect(list.text).not.toContain('internal-note');

      const requestsBefore = upstreamRequests.length;
      const unfiltered = await ask(listSessionId, 'req-example-list-unfiltered', '補貨單有哪些？', accessToken, connectorContextRef);
      expect(unfiltered.status).toBe(200);
      expect(unfiltered.text).toContain('請至少提供下列其中一項查詢條件：預計到貨日、補貨單號。');
      expect(upstreamRequests.length).toBe(requestsBefore);

      const tooLarge = await ask(listSessionId, 'req-example-list-too-large', 'RO-9999 補貨單到哪了？', accessToken, connectorContextRef);
      expect(tooLarge.status).toBe(200);
      const tooLargeEvents = parseSseResponse(tooLarge.text);
      expect(tooLargeEvents.map(({ event }) => event)).toEqual(['tool_call_started', 'tool_call_failed', 'answer_delta', 'final']);
      expect(tooLargeEvents.at(-1)?.data?.data).toEqual(expect.objectContaining({ answerDecision: 'no_answer', noAnswerReason: 'tool_failure' }));
      expect(tooLargeEvents.at(-1)?.data?.data.answer).toContain('請縮小範圍');

      runtimeReadiness.setReady('upstream', false);
      upstreamRequests.splice(0, upstreamRequests.length);
      let readinessResponse;
      try {
        readinessResponse = await ask(sessionId, 'req-example-runtime-not-ready', '北倉有幾個品項低於安全庫存？', accessToken, connectorContextRef);
      } finally {
        runtimeReadiness.setReady('upstream', true);
      }
      expect(readinessResponse.status).toBe(200);
      const readinessEvents = parseSseResponse(readinessResponse.text);
      expect(readinessEvents.map(({ event }) => event)).toEqual(['tool_call_started', 'tool_call_failed', 'answer_delta', 'final']);
      expect(readinessEvents.at(-1)?.data?.data).toEqual(expect.objectContaining({
        answerDecision: 'no_answer', noAnswerReason: 'tool_failure', evidenceRefs: []
      }));
      expect(upstreamRequests).toEqual([]);

      const backendPrisma = createPrismaClient(process.env.DATABASE_URL!);
      try {
        const where = (requestId: string) => ({ where: { customerId: context.customerId, requestId } });
        const [toolCall, evidence, decision, southToolCall, readinessToolCall, readinessEvidence, readinessDecision] = await Promise.all([
          backendPrisma.toolCall.findFirst(where('req-example-north')),
          backendPrisma.evidenceRef.findFirst(where('req-example-north')),
          backendPrisma.answerDecision.findFirst(where('req-example-north')),
          backendPrisma.toolCall.findFirst(where('req-example-south')),
          backendPrisma.toolCall.findFirst(where('req-example-runtime-not-ready')),
          backendPrisma.evidenceRef.findFirst(where('req-example-runtime-not-ready')),
          backendPrisma.answerDecision.findFirst(where('req-example-runtime-not-ready'))
        ]);
        expect(toolCall).toMatchObject({
          toolName: TOOL_KEY, toolVersion: '1.0.0', status: 'success', executionStatus: 'executed',
          permissionResult: { scopes: [`menu:${INVENTORY_MENU}:read`] },
          outputSummary: {
            canonicalToolKey: TOOL_KEY, schemaVersion: '1.0.0',
            fieldPaths: ['lowStockItems', 'metricKey'], fieldCount: 2, evidenceProvenanceFields: ['metricKey']
          }
        });
        expect(evidence).toMatchObject({
          sourceId: TOOL_KEY, fieldPaths: ['lowStockItems', 'metricKey'],
          summary: { fields: { lowStockItems: 7, metricKey: TOOL_KEY } }
        });
        expect(decision).toMatchObject({ status: 'answered' });
        expect(southToolCall).toMatchObject({ toolName: TOOL_KEY, toolVersion: '1.0.0', status: 'success' });
        expect(readinessToolCall).toMatchObject({ status: 'failed', executionStatus: 'failed', errorCode: 'TOOL_EXECUTION_FAILED' });
        expect(readinessEvidence).toBeNull();
        expect(readinessDecision).toMatchObject({ status: 'no_answer' });
      } finally {
        await backendPrisma.$disconnect();
      }
      const released = response.text;
      expect(released).not.toContain(nativeAccessToken);
      expect(released).not.toContain(connectorContextRef);
      expect(released).not.toContain('configured-entry');
      expect(released).not.toContain('X-Api-Key');
      expect(released).not.toContain('assistant-connector-service+jwt');
    } finally {
      await gateway.dispose();
      await bridge.close();
      await upstreamAuthority.dispose();
      await new Promise<void>((resolve) => runtimeServer.close(() => resolve()));
      await runtimeApp.close();
      await new Promise<void>((resolve) => upstream.close(() => resolve()));
    }
  }, 120_000);
});

function runtimeEnvironmentFor(
  binding: NonNullable<BridgeConfigService['configuration']['connectorBinding']>,
  centralJwk: Readonly<Record<string, unknown>>,
  integration: ReturnType<typeof createExampleIntegration>,
  upstreamPort: number,
  mountedManifestPaths: readonly string[]
): Record<string, unknown> {
  const context = exampleContext();
  const { connector } = exampleProfile();
  return {
    CONNECTOR_RUNTIME_PROCESS_ROLE: 'single-replica', CONNECTOR_REPLAY_CACHE_MAX_ENTRIES: '64',
    CONNECTOR_BINDING_STORE_MAX_ENTRIES: '4096', CONNECTOR_BINDING_SCOPE_MAX_ENTRIES: '64',
    CONNECTOR_BINDING_SWEEP_BATCH_SIZE: '128',
    CONNECTOR_RUNTIME_CONTEXT_JSON: JSON.stringify([context]),
    CONNECTOR_CENTRAL_TRUST_KEYS_JSON: JSON.stringify([{
      kind: 'central-invocation', profileKey: connector.centralServiceProfileKey, typ: 'assistant-connector-service+jwt',
      issuer: 'urn:assistant:connector', subject: 'central-adapter',
      audience: `urn:assistant:connector:${context.customerId}:${context.integrationId}:${context.hostApp}:${connector.key}:${context.connectorInstanceId}`,
      keyDomain: CENTRAL_KEY_DOMAIN, trustedContext: context,
      keys: [{ kid: 'example-central', status: 'active', publicJwk: centralJwk }]
    }]),
    CONNECTOR_BINDING_BOOTSTRAP_PROFILES_JSON: JSON.stringify([{
      kind: 'binding-bootstrap', profileKey: binding.serviceAuth.profileKey, typ: binding.serviceAuth.typ,
      issuer: binding.serviceAuth.issuer, subject: binding.serviceAuth.subject, audience: binding.serviceAuth.audience,
      keyDomain: binding.serviceAuth.keyDomain, trustedContext: context,
      keys: binding.serviceAuth.keys.map((key) => ({ kid: key.kid, status: key.status, publicJwk: key.publicJwk })),
      providerKey: binding.context.providerKey
    }]),
    CONNECTOR_MANIFEST_FILES: JSON.stringify(mountedManifestPaths),
    CONNECTOR_CREDENTIAL_PROFILES_JSON: JSON.stringify(integration.credentialProfiles),
    CONNECTOR_UPSTREAMS_JSON: JSON.stringify(connector.upstreams.map((upstream) => ({
      upstreamServiceRef: upstream.upstreamServiceRef, origin: `https://${tlsFixture.hostname}:${upstreamPort}`, basePath: upstream.basePath,
      addressMode: 'test_loopback_tls', allowedCidrs: ['127.0.0.0/8']
    })))
  };
}

function centralEnvironment(privateKeyPath: string, centralJwk: Readonly<Record<string, unknown>>, runtimePort: number) {
  const deployment = exampleConnectorDeployment(`https://${tlsFixture.hostname}:${runtimePort}/v1/connector/invocations`);
  return {
    ASSISTANT_CONNECTOR_SERVICE_ISSUER: 'urn:assistant:connector',
    ASSISTANT_CONNECTOR_DEPLOYMENTS_JSON: JSON.stringify([deployment]),
    ASSISTANT_CONNECTOR_SERVICE_KEYS_JSON: JSON.stringify([{
      profileKey: deployment.serviceAuthProfileKey, typ: 'assistant-connector-service+jwt',
      subject: 'central-adapter', keyDomain: CENTRAL_KEY_DOMAIN,
      keys: [{ kid: 'example-central', status: 'active', publicJwk: centralJwk, privateKeyReference: `file://${privateKeyPath}` }]
    }])
  };
}

function unsignedNativeJwt(claims: Record<string, unknown>): string {
  return [
    Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url'),
    Buffer.from(JSON.stringify(claims)).toString('base64url'),
    'fixture-signature'
  ].join('.');
}

function listen(server: ReturnType<typeof createServer>): Promise<void> {
  return new Promise((resolve, reject) => server.listen(0, '127.0.0.1', resolve).once('error', reject));
}
