import { randomBytes, randomUUID } from 'node:crypto';
import {
  executionScopedCredentialMaterial,
  opaqueCredentialHandle,
  type BindingBootstrapProfileContract,
  type BindingBootstrapProvider,
  type BindingBootstrapProviderResult,
  type BindingRevocationReason,
  type ConnectorBindingTrustedContextV1,
  type CredentialProvider,
  type OpaqueCredentialHandle,
  type ValidatedProviderPayload
} from '@internal-ai-assistant/connector-sdk';
import { BOOTSTRAP_PROFILE_KEY, BOOTSTRAP_PROVIDER_KEY, CREDENTIAL_KIND } from './company-x.constants';

/** What the Identity Bridge sends when a signed-in user's session is bound to this Connector. */
interface BridgeBindingPayload {
  readonly nativeAccessToken: string;
  readonly acceptedSubject: string;
  readonly acceptedOrganization: string;
  readonly acceptedEntry: string;
}

interface StoredCredential {
  readonly apiKey: string;
  readonly trustedContext: ConnectorBindingTrustedContextV1;
  readonly credentialGeneration: string;
}

const PAYLOAD_FIELDS = ['acceptedEntry', 'acceptedOrganization', 'acceptedSubject', 'nativeAccessToken'];

/**
 * Keeps each bound user's credential in memory behind an opaque handle, and returns it only for the same
 * trusted context. The (fictional) Company X ERP API accepts the user's access token as an API key.
 */
export class CompanyXCredentialProvider implements BindingBootstrapProvider<typeof BOOTSTRAP_PROFILE_KEY, BridgeBindingPayload>, CredentialProvider {
  readonly bootstrapProviderKey = BOOTSTRAP_PROVIDER_KEY;
  readonly serviceProfileKey = BOOTSTRAP_PROFILE_KEY;
  readonly key = BOOTSTRAP_PROVIDER_KEY;
  readonly credentialKind = CREDENTIAL_KIND;
  readonly contract: BindingBootstrapProfileContract<typeof BOOTSTRAP_PROFILE_KEY, BridgeBindingPayload> = Object.freeze({
    profileKey: BOOTSTRAP_PROFILE_KEY,
    maxProviderPayloadBytes: 12_288,
    parseProviderPayload
  });
  private readonly credentials = new Map<string, StoredCredential>();

  async create(payload: ValidatedProviderPayload<typeof BOOTSTRAP_PROFILE_KEY, BridgeBindingPayload>,
    trustedContext: ConnectorBindingTrustedContextV1): Promise<BindingBootstrapProviderResult> {
    if (payload.acceptedSubject !== trustedContext.actorId || payload.acceptedOrganization !== trustedContext.organizationId) {
      throw new Error('Binding context mismatch.');
    }
    const handle = opaqueCredentialHandle(`cx_${randomBytes(32).toString('base64url')}`);
    if (!handle || this.credentials.has(handle)) throw new Error('Credential handle unavailable.');
    const credentialGeneration = randomUUID();
    this.credentials.set(handle, Object.freeze({ apiKey: payload.nativeAccessToken, trustedContext: Object.freeze({ ...trustedContext }), credentialGeneration }));
    return Object.freeze({ credentialProviderKey: this.key, opaqueCredentialHandle: handle, credentialGeneration, providerMetadata: Object.freeze({}) });
  }

  async resolve(handle: string, trustedContext: ConnectorBindingTrustedContextV1, credentialGeneration: string) {
    const stored = this.credentials.get(handle);
    if (!stored || stored.credentialGeneration !== credentialGeneration || !sameContext(stored.trustedContext, trustedContext)) {
      throw new Error('Credential unavailable.');
    }
    return executionScopedCredentialMaterial(Object.freeze({ apiKey: stored.apiKey }));
  }

  async revoke(handle: OpaqueCredentialHandle, _reason: BindingRevocationReason): Promise<void> {
    this.credentials.delete(handle);
  }
}

function parseProviderPayload(value: unknown) {
  const invalid = Object.freeze({ ok: false as const, code: 'CONNECTOR_REQUEST_INVALID' as const });
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).sort().join() !== PAYLOAD_FIELDS.join()) return invalid;
  const fields = value as BridgeBindingPayload;
  const limits: Record<keyof BridgeBindingPayload, number> = { nativeAccessToken: 12_000, acceptedSubject: 128, acceptedOrganization: 128, acceptedEntry: 128 };
  for (const [name, maximum] of Object.entries(limits)) {
    const field: unknown = fields[name as keyof BridgeBindingPayload];
    if (typeof field !== 'string' || field.length < 1 || field.length > maximum || /[\r\n]/.test(field)) return invalid;
  }
  return Object.freeze({ ok: true as const, value: Object.freeze({ ...fields }) });
}

function sameContext(left: ConnectorBindingTrustedContextV1, right: ConnectorBindingTrustedContextV1): boolean {
  return (['customerId', 'integrationId', 'hostApp', 'connectorInstanceId', 'organizationId', 'actorId'] as const)
    .every((key) => left[key] === right[key]);
}
