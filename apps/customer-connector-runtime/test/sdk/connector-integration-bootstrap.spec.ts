import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ConnectorIntegrationError,
  CONNECTOR_SDK_PACKAGE_NAME,
  connectorSdkVersion,
  createConnectorRuntimeFromIntegration,
  loadConnectorIntegration,
  type ConnectorIntegrationErrorCode,
  type ConnectorIntegrationModule
} from '@internal-ai-assistant/connector-sdk';
import { RuntimeReadinessService, validRuntimeEnvironment } from '@internal-ai-assistant/connector-sdk/testing';

const EMPTY_INTEGRATION = {
  bootstrapProviders: [], credentialProviders: [], credentialStrategies: [], credentialProfiles: [], manifestFiles: []
};

function integrationDirectory(files: Readonly<Record<string, string>>): string {
  const directory = mkdtempSync(join(tmpdir(), 'connector-integration-'));
  for (const [name, content] of Object.entries(files)) writeFileSync(join(directory, name), content);
  return directory;
}

function packageJson(peerDependencies?: Record<string, string>): string {
  return JSON.stringify({ name: 'fixture-integration', version: '1.0.0', main: 'index.js', peerDependencies });
}

const VALID_INDEX = 'exports.createIntegration = () => ({ bootstrapProviders: [], credentialProviders: [], ' +
  'credentialStrategies: [], credentialProfiles: [], manifestFiles: [] });';

function expectCode(action: () => unknown, code: ConnectorIntegrationErrorCode): void {
  expect(action).toThrow(ConnectorIntegrationError);
  try { action(); } catch (error) { expect((error as ConnectorIntegrationError).code).toBe(code); }
}

async function expectRejectedCode(action: () => Promise<unknown>, code: ConnectorIntegrationErrorCode): Promise<void> {
  await expect(action()).rejects.toMatchObject({ name: 'ConnectorIntegrationError', code });
}

function runtimeEnvironment(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { ...validRuntimeEnvironment(), CONNECTOR_MANIFEST_FILES: '[]', CONNECTOR_CREDENTIAL_PROFILES_JSON: '[]', ...overrides };
}

describe('Connector SDK integration loading', () => {
  const sdkRange = { [CONNECTOR_SDK_PACKAGE_NAME]: '^1.0.0-0' };

  it('reports the version of the installed SDK package', () => {
    const manifest = JSON.parse(readFileSync(join(__dirname, '../../package.json'), 'utf8')) as { name: string; version: string };
    expect(manifest.name).toBe(CONNECTOR_SDK_PACKAGE_NAME);
    expect(connectorSdkVersion()).toBe(manifest.version);
  });

  it('loads an integration that declares a satisfied SDK range and exports createIntegration', () => {
    const directory = integrationDirectory({ 'package.json': packageJson(sdkRange), 'index.js': VALID_INDEX });
    expect(typeof loadConnectorIntegration(directory, '1.0.0').createIntegration).toBe('function');
    expect(typeof loadConnectorIntegration(directory, '1.0.0-alpha.0').createIntegration).toBe('function');
  });

  it('fails closed on a relative or missing integration directory', () => {
    expectCode(() => loadConnectorIntegration('integration', '1.0.0'), 'integration_module_invalid');
    const missing = join(mkdtempSync(join(tmpdir(), 'connector-integration-')), 'absent');
    mkdirSync(missing);
    expectCode(() => loadConnectorIntegration(missing, '1.0.0'), 'integration_package_missing');
  });

  it('fails closed when the SDK range is missing or not satisfied', () => {
    const noRange = integrationDirectory({ 'package.json': packageJson(), 'index.js': VALID_INDEX });
    expectCode(() => loadConnectorIntegration(noRange, '1.0.0'), 'integration_sdk_range_missing');
    const newer = integrationDirectory({ 'package.json': packageJson({ [CONNECTOR_SDK_PACKAGE_NAME]: '^2.0.0' }), 'index.js': VALID_INDEX });
    expectCode(() => loadConnectorIntegration(newer, '1.4.0'), 'integration_sdk_range_unsatisfied');
  });

  it('fails closed when the module does not export createIntegration', () => {
    const directory = integrationDirectory({ 'package.json': packageJson(sdkRange), 'index.js': 'exports.other = () => ({});' });
    expectCode(() => loadConnectorIntegration(directory, '1.0.0'), 'integration_module_invalid');
  });
});

describe('Connector SDK Runtime composition from an integration', () => {
  const module = (integration: unknown): ConnectorIntegrationModule =>
    ({ createIntegration: () => integration }) as unknown as ConnectorIntegrationModule;

  it('rejects an integration whose registration lists are not arrays', async () => {
    await expectRejectedCode(() => createConnectorRuntimeFromIntegration(module({ ...EMPTY_INTEGRATION, manifestFiles: 'x' }),
      runtimeEnvironment()), 'integration_invalid');
  });

  it('rejects deployment configuration that does not declare exactly the shipped manifests and profiles', async () => {
    const integration = module({ ...EMPTY_INTEGRATION, manifestFiles: ['/app/integration/a.manifest.json'] });
    await expectRejectedCode(() => createConnectorRuntimeFromIntegration(integration, runtimeEnvironment()),
      'manifest_configuration_mismatch');
    await expectRejectedCode(() => createConnectorRuntimeFromIntegration(module(EMPTY_INTEGRATION),
      runtimeEnvironment({ CONNECTOR_MANIFEST_FILES: undefined })), 'manifest_configuration_mismatch');
    await expectRejectedCode(() => createConnectorRuntimeFromIntegration(module(EMPTY_INTEGRATION),
      runtimeEnvironment({ CONNECTOR_CREDENTIAL_PROFILES_JSON: '[{}]' })), 'credential_profile_configuration_mismatch');
  });

  it('creates the Runtime when the declarations match, without claiming production readiness', async () => {
    const app = await createConnectorRuntimeFromIntegration(module(EMPTY_INTEGRATION), runtimeEnvironment());
    await app.init();
    try {
      expect(app.get(RuntimeReadinessService).getPublicReadiness().productionReady).toBe(false);
    } finally { await app.close(); }
  });
});
