import { join } from 'node:path';

// These keys must match deploy/<environment>/deploy-profile.json (connector.binding and connector.credentialProfiles).

/** Binding transport the Identity Bridge uses to hand over the signed-in user's credential. */
export const BOOTSTRAP_PROFILE_KEY = 'BRIDGE_BINDING_TRANSPORT_V1';
export const BOOTSTRAP_PROVIDER_KEY = 'company-x-erp-bootstrap-v1';
export const CREDENTIAL_PROFILE_REF = 'company-x-erp-api-key-v1';
export const API_KEY_STRATEGY_KEY = 'company-x-api-key-v1';
export const CREDENTIAL_KIND = 'api-key-v1';

/** Manifests sit next to the compiled integration (`/app/integration` in the image). */
export const MANIFEST_FILES = Object.freeze([join(__dirname, 'company-x-inventory.manifest.json')]);
