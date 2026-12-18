import { Injectable } from '@nestjs/common';
import { CapabilityBindingResolverService } from '../capabilities/capability-binding-resolver.service';
import { CapabilityCatalogRegistry } from '../capabilities/capability-catalog.registry';
import { validateExperienceAgainstCatalogs } from './assistant-experience.rules';
import type { AssistantExperiencePayloadV1, ExperienceConfigError } from './assistant-experience.types';

/** Cross-checks an experience configuration against the Capability Packs this deployment has loaded (rules in `assistant-experience.rules.ts`). */
@Injectable()
export class AssistantExperienceValidator {
  constructor(
    private readonly registry: CapabilityCatalogRegistry,
    private readonly bindings: CapabilityBindingResolverService
  ) {}

  validate(payload: AssistantExperiencePayloadV1): Promise<readonly ExperienceConfigError[]> {
    return validateExperienceAgainstCatalogs(payload, {
      resolveCatalog: (scope) => this.registry.resolveCatalog(scope),
      resolveBinding: (catalog, capabilityKey, parameters) => this.bindings.resolve(catalog, capabilityKey, parameters)
    });
  }
}
