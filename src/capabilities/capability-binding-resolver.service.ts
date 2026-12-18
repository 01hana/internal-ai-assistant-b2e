import { Injectable } from '@nestjs/common';
import { ToolRegistryService } from '../tools/tool-registry.service';
import {
  resolveApplicableBindingMetadata,
  resolveCapabilityBinding,
  validateCapabilityCatalogBindings
} from './capability-binding.rules';
import type { CanonicalParameterValueV1, CapabilityResolutionResultV1, ScopedCapabilityCatalogV1 } from './capability-pack.types';

/** Nest entry point for the Capability binding rules (`capability-binding.rules.ts`) backed by the Tool registry. */
@Injectable()
export class CapabilityBindingResolverService {
  constructor(private readonly tools: ToolRegistryService) {}

  validateCatalog(catalog: ScopedCapabilityCatalogV1): Promise<void> {
    return validateCapabilityCatalogBindings(catalog, this.tools);
  }

  resolve(
    catalog: ScopedCapabilityCatalogV1,
    capabilityKey: string,
    parameters: Readonly<Record<string, CanonicalParameterValueV1>>
  ): Promise<CapabilityResolutionResultV1> {
    return resolveCapabilityBinding(catalog, capabilityKey, parameters, this.tools);
  }

  /** Metadata-only selection for a deny-only scope check; never materializes a Tool candidate. */
  resolveApplicableBindingMetadata(
    catalog: ScopedCapabilityCatalogV1,
    capabilityKey: string,
    parameters: Readonly<Record<string, CanonicalParameterValueV1>>
  ): Readonly<{ bindingId: string; bindingVersion: string; toolKey: string; toolVersion: string }> | undefined {
    return resolveApplicableBindingMetadata(catalog, capabilityKey, parameters);
  }
}
