import type { INestApplication } from '@nestjs/common';
import type { BindingBootstrapProvider } from '../bindings/binding-bootstrap-provider';
import type {
  CredentialApplicationStrategy,
  CredentialProfileConfiguration,
  CredentialProvider
} from '../credentials/credential.types';
import { createCustomerConnectorRuntimeApplication } from '../main';

/** What a customer integration registers with the Connector Runtime. */
export interface ConnectorIntegration {
  readonly bootstrapProviders: readonly BindingBootstrapProvider[];
  readonly credentialProviders: readonly CredentialProvider[];
  readonly credentialStrategies: readonly CredentialApplicationStrategy[];
  readonly credentialProfiles: readonly CredentialProfileConfiguration[];
  /** Absolute paths of the operation manifests this integration ships. */
  readonly manifestFiles: readonly string[];
}

/** The module a customer image places at the integration directory (`index.js`). */
export interface ConnectorIntegrationModule {
  createIntegration(environment: Record<string, unknown>): ConnectorIntegration;
}

export type ConnectorIntegrationErrorCode =
  | 'integration_module_invalid'
  | 'integration_invalid'
  | 'integration_package_missing'
  | 'integration_sdk_range_missing'
  | 'integration_sdk_range_unsatisfied'
  | 'manifest_configuration_mismatch'
  | 'credential_profile_configuration_mismatch';

export class ConnectorIntegrationError extends Error {
  constructor(readonly code: ConnectorIntegrationErrorCode) {
    super(`Connector integration rejected: ${code}`);
    this.name = 'ConnectorIntegrationError';
  }
}

const INTEGRATION_LISTS = [
  'bootstrapProviders',
  'credentialProviders',
  'credentialStrategies',
  'credentialProfiles',
  'manifestFiles'
] as const;

export function assertConnectorIntegrationModule(value: unknown): asserts value is ConnectorIntegrationModule {
  if (!isRecord(value) || typeof value.createIntegration !== 'function') {
    throw new ConnectorIntegrationError('integration_module_invalid');
  }
}

/**
 * Builds the Runtime for one customer integration. The deployment configuration must declare exactly the
 * manifests and credential profiles the integration ships; any difference fails closed.
 */
export async function createConnectorRuntimeFromIntegration(
  integrationModule: ConnectorIntegrationModule,
  environment: Record<string, unknown> = process.env
): Promise<INestApplication> {
  assertConnectorIntegrationModule(integrationModule);
  const integration: unknown = integrationModule.createIntegration(environment);
  assertConnectorIntegration(integration);
  if (!matchesDeclaredJson(environment.CONNECTOR_MANIFEST_FILES, integration.manifestFiles)) {
    throw new ConnectorIntegrationError('manifest_configuration_mismatch');
  }
  if (!matchesDeclaredJson(environment.CONNECTOR_CREDENTIAL_PROFILES_JSON, integration.credentialProfiles)) {
    throw new ConnectorIntegrationError('credential_profile_configuration_mismatch');
  }
  return createCustomerConnectorRuntimeApplication(environment, integration.bootstrapProviders, {
    credentialProviders: integration.credentialProviders,
    credentialStrategies: integration.credentialStrategies
  });
}

function assertConnectorIntegration(value: unknown): asserts value is ConnectorIntegration {
  if (!isRecord(value) || INTEGRATION_LISTS.some((key) => !Array.isArray(value[key]))) {
    throw new ConnectorIntegrationError('integration_invalid');
  }
}

function matchesDeclaredJson(value: unknown, expected: readonly unknown[]): boolean {
  if (typeof value !== 'string') return false;
  try {
    return JSON.stringify(JSON.parse(value)) === JSON.stringify(expected);
  } catch {
    return false;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
