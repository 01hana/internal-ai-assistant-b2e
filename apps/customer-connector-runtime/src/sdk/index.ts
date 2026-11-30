/**
 * Public API of the Connector Runtime for customer integrations (`@internal-ai-assistant/connector-sdk`).
 * Customer code must import only from this entry or `@internal-ai-assistant/connector-sdk/testing`.
 */
export type {
  BindingBootstrapProfileContract,
  ConnectorBindingTrustedContextV1,
  ExecutionScopedCredentialMaterial,
  ValidatedProviderPayload
} from '@internal-ai-assistant/connector-runtime-contract';
export {
  opaqueCredentialHandle,
  type BindingBootstrapProvider,
  type BindingBootstrapProviderResult,
  type OpaqueCredentialHandle
} from '../bindings/binding-bootstrap-provider';
export type { BindingRevocationReason } from '../bindings/binding.types';
export {
  appliedCredentialRequest,
  executionScopedCredentialMaterial,
  type AppliedCredentialRequest,
  type CredentialApplicationStrategy,
  type CredentialProfileConfiguration,
  type CredentialProvider
} from '../credentials/credential.types';
export type { MappedReadRequest } from '../manifest/request-profile.registry';
export { createCustomerConnectorRuntimeApplication } from '../main';
export {
  ConnectorIntegrationError,
  createConnectorRuntimeFromIntegration,
  type ConnectorIntegration,
  type ConnectorIntegrationErrorCode,
  type ConnectorIntegrationModule
} from './integration';
export { DEFAULT_CONNECTOR_INTEGRATION_DIRECTORY, bootstrapConnectorIntegration, loadConnectorIntegration } from './bootstrap';
export { CONNECTOR_SDK_PACKAGE_NAME, connectorSdkVersion } from './sdk-package';
