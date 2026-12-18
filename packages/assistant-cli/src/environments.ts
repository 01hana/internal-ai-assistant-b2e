import { basename, dirname, posix, resolve } from 'node:path';
import { OperationManifestRegistry } from '../../../apps/customer-connector-runtime/src/manifest/operation-manifest.registry';
import { validateExperienceAgainstCatalogs } from '../../../src/assistant-experience/assistant-experience.rules';
import { resolveCapabilityBinding } from '../../../src/capabilities/capability-binding.rules';
import { buildScopedCatalogs } from '../../../src/capabilities/capability-catalog.build';
import type { CustomerCapabilityPackV1, ScopedCapabilityCatalogV1 } from '../../../src/capabilities/capability-pack.types';
import { type Diagnostics, jsonPathToPointer, pointer } from './diagnostics';
import { type BundleFile, type DeployProfileJson, errorCode, type Loaded, type ProjectIndex, toolId, toolSource } from './files';

// Cross-file checks for one environment: what `deploy/<environment>/deploy-profile.json` delivers together
// (the same set prepare-delivery copies) must be consistent with the bundle `provision/<environment>.json`.
// Like prepare-delivery, Pack and experience sources are relative to the customer root (the validated directory).

const CONTEXT_KEYS = ['customerId', 'integrationId', 'hostApp'] as const;

export async function checkEnvironment(root: string, profile: Loaded<DeployProfileJson>, index: ProjectIndex, diagnostics: Diagnostics): Promise<void> {
  const environment = basename(dirname(profile.absolute));
  const bundlePath = resolve(root, 'provision', `${environment}.json`);
  const bundle = index.bundles.find((candidate) => candidate.absolute === bundlePath);
  if (!bundle) {
    diagnostics.add(profile.file, '', 'PROFILE_BUNDLE_MISSING', `找不到環境 ${environment} 的 provisioning bundle（provision/${environment}.json）`);
    return;
  }
  checkBundle(profile, bundle, diagnostics);
  checkConnector(profile, bundle, index, diagnostics);
  const catalogs = checkPacks(root, profile, bundle, environment, index, diagnostics);
  if (catalogs) await checkExperience(root, profile, bundle, catalogs, environment, index, diagnostics);
}

function checkBundle({ file, value }: Loaded<DeployProfileJson>, bundle: BundleFile, diagnostics: Diagnostics): void {
  for (const key of CONTEXT_KEYS) {
    if (bundle.value[key] !== value.context[key]) {
      diagnostics.add(file, pointer('context', key), 'CONTEXT_MISMATCH', `與 ${bundle.file} 不同（${value.context[key]} ≠ ${bundle.value[key]}）`);
    }
  }
  const operations = value.connector.operations.map(({ key, version }) => toolId(key, version)).sort();
  const tools = bundle.tools.map(({ value: tool }) => toolId(tool.name, tool.version)).sort();
  if (operations.join('\n') !== tools.join('\n')) {
    diagnostics.add(file, '/connector/operations', 'OPERATIONS_MISMATCH', `與 ${bundle.file} 的 Tool 不同（${tools.join(', ')}）`);
  }
}

function checkConnector({ file, value }: Loaded<DeployProfileJson>, bundle: BundleFile, index: ProjectIndex, diagnostics: Diagnostics): void {
  const connector = value.connector;
  for (const tool of bundle.tools) {
    if (tool.value.connectorKey !== connector.key) {
      diagnostics.add(tool.file, '/connectorKey', 'TOOL_CONNECTOR_MISMATCH', `與 ${file} 的 connector.key（${connector.key}）不同`);
    }
  }
  const manifests = connector.manifestFiles.flatMap((manifestFile, position) => {
    const manifest = index.manifests.get(posix.basename(manifestFile));
    if (!manifest) diagnostics.add(file, pointer('connector', 'manifestFiles', position), 'MANIFEST_MISSING', `找不到 ${posix.basename(manifestFile)}（請確認 connectorManifests 設定）`);
    return manifest ? [manifest] : [];
  });
  if (manifests.length !== connector.manifestFiles.length) return;
  if (!new OperationManifestRegistry(manifests.map((manifest) => manifest.value)).isValid) {
    diagnostics.add(file, '/connector/manifestFiles', 'MANIFEST_SET_INVALID', '這些 manifest 一起載入時有重複的 operation');
  }
  const credentialProfiles = new Set(connector.credentialProfiles.map((profile) => profile.credentialProfileRef));
  const upstreams = new Set(connector.upstreams.map((upstream) => upstream.upstreamServiceRef));
  const declared = new Set<string>();
  for (const manifest of manifests) {
    if (manifest.value.connectorKey !== connector.key) {
      diagnostics.add(manifest.file, '/connectorKey', 'CONNECTOR_KEY_MISMATCH', `與 ${file} 的 connector.key（${connector.key}）不同`);
    }
    manifest.value.operations.forEach((operation, position) => {
      declared.add(toolId(operation.operationKey, operation.contractVersion));
      if (!credentialProfiles.has(operation.credentialProfileRef)) {
        diagnostics.add(manifest.file, pointer('operations', position, 'credentialProfileRef'), 'CREDENTIAL_PROFILE_UNKNOWN', `${file} 沒有這個 credential profile`);
      }
      if (!upstreams.has(operation.upstreamServiceRef)) {
        diagnostics.add(manifest.file, pointer('operations', position, 'upstreamServiceRef'), 'UPSTREAM_UNKNOWN', `${file} 沒有這個 upstream`);
      }
    });
  }
  connector.operations.forEach(({ key, version }, position) => {
    if (!declared.has(toolId(key, version))) {
      diagnostics.add(file, pointer('connector', 'operations', position), 'OPERATION_NOT_IN_MANIFEST', `${toolId(key, version)} 不在 manifestFiles 中`);
    }
  });
}

/** Active Packs of the environment; returns their catalogs when they load together, as the Core loader does. */
function checkPacks(root: string, profile: Loaded<DeployProfileJson>, bundle: BundleFile, environment: string, index: ProjectIndex,
  diagnostics: Diagnostics): ScopedCapabilityCatalogV1[] | undefined {
  const { file, value } = profile;
  const provisioned = new Set(bundle.tools.map(({ value: tool }) => toolId(tool.name, tool.version)));
  const packs: CustomerCapabilityPackV1[] = [];
  value.core.capabilityPacks.forEach(({ source }, position) => {
    const at = pointer('core', 'capabilityPacks', position, 'source');
    const pack = index.packs.get(resolve(root, source));
    if (!pack) return diagnostics.add(file, at, 'PACK_SOURCE_INVALID', `${source} 不是有效的 Capability Pack（請確認 capabilityPacks 設定）`);
    if (!pack.value.active) diagnostics.add(file, at, 'PACK_INACTIVE', `${source} 的 active 是 false`);
    if (pack.value.customerId !== value.context.customerId || pack.value.integrationId !== value.context.integrationId ||
        !pack.value.hostApps.includes(value.context.hostApp)) {
      diagnostics.add(file, at, 'PACK_CONTEXT_MISMATCH', `${source} 的 customerId、integrationId 或 hostApps 與 context 不符`);
    }
    pack.value.bindings.forEach(({ active, target }, binding) => {
      if (active && !provisioned.has(toolId(target.toolKey, target.toolVersion))) {
        diagnostics.add(pack.file, pointer('bindings', binding, 'target'), 'TOOL_NOT_PROVISIONED', `${toolId(target.toolKey, target.toolVersion)} 不在 ${bundle.file}（環境 ${environment}）`);
      }
    });
    packs.push(pack.value);
  });
  if (packs.length !== value.core.capabilityPacks.length) return undefined;
  try {
    return buildScopedCatalogs(packs);
  } catch (error) {
    diagnostics.add(file, '/core/capabilityPacks', errorCode(error, 'CAPABILITY_PACK_INVALID'), 'Active Pack 之間的範圍、能力或 binding 重複');
    return undefined;
  }
}

async function checkExperience(root: string, profile: Loaded<DeployProfileJson>, bundle: BundleFile, catalogs: readonly ScopedCapabilityCatalogV1[],
  environment: string, index: ProjectIndex, diagnostics: Diagnostics): Promise<void> {
  const source = profile.value.core.assistantExperience;
  const experience = index.experiences.get(resolve(root, source));
  if (!experience) {
    diagnostics.add(profile.file, '/core/assistantExperience', 'EXPERIENCE_SOURCE_INVALID', `${source} 不是有效的體驗設定（請確認 assistantExperiences 設定）`);
    return;
  }
  const tools = toolSource(bundle.tools);
  const byScope = new Map(catalogs.map((catalog) => [scopeKey(catalog), catalog]));
  const errors = await validateExperienceAgainstCatalogs(experience.value, {
    resolveCatalog: (scope) => {
      const catalog = byScope.get(scopeKey(scope));
      return catalog ? { available: true, catalog } : { available: false, reasonCode: 'NO_ACTIVE_CAPABILITY_PACK' };
    },
    resolveBinding: (catalog, capabilityKey, parameters) => resolveCapabilityBinding(catalog, capabilityKey, parameters, tools)
  });
  for (const error of errors) {
    diagnostics.add(experience.file, jsonPathToPointer(error.path), error.code, `與環境 ${environment} 的 Active Pack 不符`);
  }
}

function scopeKey(scope: Readonly<{ customerId: string; integrationId: string; hostApp: string }>): string {
  return `${scope.customerId}\0${scope.integrationId}\0${scope.hostApp}`;
}
