import { Inject, Injectable } from '@nestjs/common';
import { lstat, readFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { ToolRegistryService } from '../tools/tool-registry.service';
import { CapabilityCatalogRegistry } from './capability-catalog.registry';
import { CapabilityBindingResolverService } from './capability-binding-resolver.service';
import { assertActiveToolTargets, buildScopedCatalogs } from './capability-catalog.build';
import { MAX_PACK_BYTES, parseCustomerCapabilityPackJsonV1 } from './capability-pack.parser';
import type { CustomerCapabilityPackV1, ScopedCapabilityCatalogV1 } from './capability-pack.types';

export interface CapabilityPackFileAccess {
  inspect(path: string): Promise<Readonly<{
    regular: boolean;
    symbolicLink: boolean;
    size: number;
  }>>;
  read(path: string): Promise<Uint8Array>;
}

export const CAPABILITY_PACK_FILE_ACCESS = Symbol('CAPABILITY_PACK_FILE_ACCESS');

export const NODE_CAPABILITY_PACK_FILE_ACCESS: CapabilityPackFileAccess = Object.freeze({
  async inspect(path: string) {
    const stat = await lstat(path);
    return Object.freeze({
      regular: stat.isFile(),
      symbolicLink: stat.isSymbolicLink(),
      size: stat.size
    });
  },
  async read(path: string) {
    return new Uint8Array(await readFile(path));
  }
});

@Injectable()
export class CapabilityPackLoader {
  constructor(
    private readonly registry: CapabilityCatalogRegistry,
    private readonly tools: ToolRegistryService,
    @Inject(CAPABILITY_PACK_FILE_ACCESS) private readonly files: CapabilityPackFileAccess
  ) {}

  async loadAndInstall(pathsJson: string): Promise<void> {
    try {
      const paths = parseConfiguredPaths(pathsJson);
      const packs = await this.loadPacks(paths);
      await assertActiveToolTargets(packs, this.tools);
      const catalogs = buildScopedCatalogs(packs);
      const bindings = new CapabilityBindingResolverService(this.tools);
      for (const catalog of catalogs) await bindings.validateCatalog(catalog);
      this.registry.installRelease(catalogs);
    } catch {
      invalid();
    }
  }

  private async loadPacks(paths: readonly string[]): Promise<CustomerCapabilityPackV1[]> {
    const packs: CustomerCapabilityPackV1[] = [];
    for (const path of paths) {
      const stat = await this.files.inspect(path);
      if (!stat.regular || stat.symbolicLink || stat.size < 1 || stat.size > MAX_PACK_BYTES) {
        invalid();
      }
      const bytes = await this.files.read(path);
      packs.push(parseCustomerCapabilityPackJsonV1(bytes));
    }
    return packs;
  }

}

function parseConfiguredPaths(input: string): readonly string[] {
  if (typeof input !== 'string') invalid();
  let parsed: unknown;
  try {
    parsed = JSON.parse(input);
  } catch {
    invalid();
  }
  if (!Array.isArray(parsed) || parsed.some((path) => typeof path !== 'string' || !isAbsolute(path))) invalid();
  const uniquePaths = new Set(parsed);
  if (uniquePaths.size !== parsed.length) invalid();
  return parsed;
}

function invalid(): never {
  throw new Error('CAPABILITY_PACK_INVALID');
}
