import type { CapabilityToolSource } from './capability-binding.rules';
import type { CustomerCapabilityPackV1, ScopedCapabilityCatalogV1 } from './capability-pack.types';

// Pure Capability Pack release rules (no Nest, no file access), shared by CapabilityPackLoader and offline validation.

/** Every active binding of every active pack must target an exact executable read-only Tool version. */
export async function assertActiveToolTargets(
  packs: readonly CustomerCapabilityPackV1[],
  tools: Pick<CapabilityToolSource, 'resolveExactExecutableTool'>
): Promise<void> {
  const validatedTargets = new Set<string>();
  for (const pack of packs) {
    if (!pack.active) continue;
    for (const binding of pack.bindings) {
      if (!binding.active) continue;
      const identity = `${binding.target.toolKey}\0${binding.target.toolVersion}`;
      if (validatedTargets.has(identity)) continue;
      const result = await tools.resolveExactExecutableTool(binding.target.toolKey, binding.target.toolVersion);
      if (!result.tool) invalid();
      validatedTargets.add(identity);
    }
  }
}

/** One catalog per active pack and HostApp; duplicate scopes, capabilities or binding versions invalidate the release. */
export function buildScopedCatalogs(packs: readonly CustomerCapabilityPackV1[]): ScopedCapabilityCatalogV1[] {
  const catalogs: ScopedCapabilityCatalogV1[] = [];
  const scopeKeys = new Set<string>();
  const capabilityIdentities = new Set<string>();
  const bindingIdentities = new Set<string>();

  for (const pack of packs) {
    if (!pack.active) continue;
    const capabilities = pack.capabilities.filter((capability) => capability.active);
    const bindings = pack.bindings.filter((binding) => binding.active);
    for (const hostApp of pack.hostApps) {
      const scopeKey = `${pack.customerId}\0${pack.integrationId}\0${hostApp}`;
      for (const capability of capabilities) {
        const identity = `${scopeKey}\0${capability.capabilityKey}`;
        if (capabilityIdentities.has(identity)) invalid();
        capabilityIdentities.add(identity);
      }
      for (const binding of bindings) {
        const identity = `${scopeKey}\0${binding.bindingId}\0${binding.bindingVersion}`;
        if (bindingIdentities.has(identity)) invalid();
        bindingIdentities.add(identity);
      }
      if (scopeKeys.has(scopeKey)) invalid();
      scopeKeys.add(scopeKey);
      catalogs.push({
        version: '1',
        packId: pack.packId,
        packVersion: pack.packVersion,
        customerId: pack.customerId,
        integrationId: pack.integrationId,
        hostApp,
        capabilities,
        bindings
      });
    }
  }
  return catalogs;
}

function invalid(): never {
  throw new Error('CAPABILITY_PACK_INVALID');
}
