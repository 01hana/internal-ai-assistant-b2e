import type { ConnectorIntegration, CredentialProfileConfiguration } from '@internal-ai-assistant/connector-sdk';
import { ShinmoneBearerApplicationStrategy } from './shinmone-bearer-application.strategy';
import {
  SHINMONE_BOOTSTRAP_PROVIDER_KEY,
  SHINMONE_CREDENTIAL_KIND,
  SHINMONE_CREDENTIAL_PROFILE_REF,
  SHINMONE_BEARER_STRATEGY_KEY,
  SHINMONE_MANIFEST_PATH,
  SHINMONE_TODAY_MANIFEST_PATH,
  SHINMONE_WEEKLY_MANIFEST_PATH,
  SHINMONE_KPISTATS_DEMO_MANIFEST_PATH
} from './shinmone.constants';
import { ShinmoneIdxCredentialProvider, type ShinmoneProviderOptions } from './shinmone-idx-credential.provider';

export function createShinmoneRuntimeIntegration(
  options: ShinmoneProviderOptions & { toolMode?: 'c01' | 'kpistats-demo' } = {}
): ConnectorIntegration {
  const provider = new ShinmoneIdxCredentialProvider(options);
  const strategy = new ShinmoneBearerApplicationStrategy();
  const profile: CredentialProfileConfiguration = Object.freeze({
    credentialProfileRef: SHINMONE_CREDENTIAL_PROFILE_REF,
    credentialProviderKey: SHINMONE_BOOTSTRAP_PROVIDER_KEY,
    applicationStrategyKey: SHINMONE_BEARER_STRATEGY_KEY,
    credentialKind: SHINMONE_CREDENTIAL_KIND
  });
  return Object.freeze({
    bootstrapProviders: Object.freeze([provider]),
    credentialProviders: Object.freeze([provider]),
    credentialStrategies: Object.freeze([strategy]),
    credentialProfiles: Object.freeze([profile]),
    manifestFiles: Object.freeze(options.toolMode === 'kpistats-demo'
      ? [SHINMONE_KPISTATS_DEMO_MANIFEST_PATH]
      : [SHINMONE_MANIFEST_PATH, SHINMONE_TODAY_MANIFEST_PATH, SHINMONE_WEEKLY_MANIFEST_PATH])
  });
}

/** Integration entrypoint loaded by the Connector Runtime base image; only the six-KPI Demo mode is deployable. */
export function createIntegration(environment: Record<string, unknown>): ConnectorIntegration {
  if (environment.SHINMONE_RUNTIME_TOOL_MODE !== 'kpistats-demo') {
    throw new Error('Shinmone Runtime tool mode must be kpistats-demo.');
  }
  return createShinmoneRuntimeIntegration({ toolMode: 'kpistats-demo' });
}
