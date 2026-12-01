import type { ConnectorIntegration } from '@internal-ai-assistant/connector-sdk';
import { CompanyXApiKeyStrategy } from './company-x-api-key.strategy';
import { CompanyXCredentialProvider } from './company-x-credential.provider';
import { API_KEY_STRATEGY_KEY, BOOTSTRAP_PROVIDER_KEY, CREDENTIAL_KIND, CREDENTIAL_PROFILE_REF, MANIFEST_FILES } from './company-x.constants';

/**
 * Entry point the Connector Runtime base image loads from `/app/integration/index.js`. The deployment's
 * CONNECTOR_MANIFEST_FILES and CONNECTOR_CREDENTIAL_PROFILES_JSON must declare exactly what is returned here.
 */
export function createIntegration(_environment: Record<string, unknown>): ConnectorIntegration {
  const provider = new CompanyXCredentialProvider();
  return Object.freeze({
    bootstrapProviders: Object.freeze([provider]),
    credentialProviders: Object.freeze([provider]),
    credentialStrategies: Object.freeze([new CompanyXApiKeyStrategy()]),
    credentialProfiles: Object.freeze([Object.freeze({
      credentialProfileRef: CREDENTIAL_PROFILE_REF,
      credentialProviderKey: BOOTSTRAP_PROVIDER_KEY,
      applicationStrategyKey: API_KEY_STRATEGY_KEY,
      credentialKind: CREDENTIAL_KIND
    })]),
    manifestFiles: MANIFEST_FILES
  });
}
