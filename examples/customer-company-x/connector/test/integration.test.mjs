import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import sdkTesting from '@internal-ai-assistant/connector-sdk/testing';
import integrationModule from '../dist/index.js';

// Runs against the compiled integration (`npm run build`) and the installed connector-sdk package.
const { CredentialProfileRegistry, OperationManifestRegistry, parseConnectorOperationManifestV1 } = sdkTesting;
const CONTEXT = { customerId: 'company-x', integrationId: 'company-x-erp-assistant', hostApp: 'erp-portal',
  connectorInstanceId: 'company-x-erp-connector-1', organizationId: 'org-1', actorId: 'actor-1' };
const PAYLOAD = { nativeAccessToken: 'token-1', acceptedSubject: 'actor-1', acceptedOrganization: 'org-1', acceptedEntry: 'entry-1' };

describe('company-x integration', () => {
  const integration = integrationModule.createIntegration({});

  it('ships manifests the Runtime can load', () => {
    const manifests = integration.manifestFiles.map((file) => {
      const parsed = parseConnectorOperationManifestV1(JSON.parse(readFileSync(file, 'utf8')));
      assert.equal(parsed.ok, true);
      return parsed.value;
    });
    assert.equal(new OperationManifestRegistry(manifests).isValid, true);
  });

  it('wires its credential profile to its provider and strategy', () => {
    const registry = new CredentialProfileRegistry(integration.credentialProfiles, integration.credentialProviders, integration.credentialStrategies);
    assert.equal(registry.isValid, true);
    assert.equal(registry.has('company-x-erp-api-key-v1'), true);
  });

  it('binds a credential and applies it only for the same trusted context', async () => {
    const [provider] = integration.bootstrapProviders;
    const parsed = provider.contract.parseProviderPayload(PAYLOAD);
    assert.equal(parsed.ok, true);
    assert.equal(provider.contract.parseProviderPayload({ ...PAYLOAD, extra: 'x' }).ok, false);
    const bound = await provider.create(parsed.value, CONTEXT);
    const material = await integration.credentialProviders[0].resolve(bound.opaqueCredentialHandle, CONTEXT, bound.credentialGeneration);
    const applied = integration.credentialStrategies[0].apply(material, { method: 'GET' });
    assert.equal(applied['X-Api-Key'], 'token-1');
    await assert.rejects(integration.credentialProviders[0].resolve(bound.opaqueCredentialHandle, { ...CONTEXT, actorId: 'actor-2' }, bound.credentialGeneration));
    await provider.revoke(bound.opaqueCredentialHandle, 'administrative');
    await assert.rejects(integration.credentialProviders[0].resolve(bound.opaqueCredentialHandle, CONTEXT, bound.credentialGeneration));
  });

  it('rejects a binding for a different user than the trusted context', async () => {
    const [provider] = integration.bootstrapProviders;
    await assert.rejects(provider.create(provider.contract.parseProviderPayload({ ...PAYLOAD, acceptedSubject: 'actor-2' }).value, CONTEXT));
  });
});
