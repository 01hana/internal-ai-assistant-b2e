import {
  appliedCredentialRequest,
  type AppliedCredentialRequest,
  type CredentialApplicationStrategy,
  type ExecutionScopedCredentialMaterial,
  type MappedReadRequest
} from '@internal-ai-assistant/connector-sdk';
import { API_KEY_STRATEGY_KEY, CREDENTIAL_KIND } from './company-x.constants';

/** Sends the bound credential to the Company X ERP API in the `X-Api-Key` header. */
export class CompanyXApiKeyStrategy implements CredentialApplicationStrategy {
  readonly key = API_KEY_STRATEGY_KEY;
  readonly credentialKind = CREDENTIAL_KIND;

  apply(material: ExecutionScopedCredentialMaterial, request: MappedReadRequest): AppliedCredentialRequest {
    const { apiKey, ...rest } = material as unknown as Record<string, unknown>;
    if (Object.keys(rest).length > 0 || typeof apiKey !== 'string' || apiKey.length < 1 || apiKey.length > 12_000 || /[\r\n]/.test(apiKey)) {
      throw new Error('Credential material unavailable.');
    }
    return appliedCredentialRequest(Object.freeze({ request, 'X-Api-Key': apiKey }));
  }
}
