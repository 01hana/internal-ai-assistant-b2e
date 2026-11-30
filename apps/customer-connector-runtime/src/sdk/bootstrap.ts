import 'reflect-metadata';
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { satisfies } from 'semver';
import {
  ConnectorIntegrationError,
  assertConnectorIntegrationModule,
  createConnectorRuntimeFromIntegration,
  type ConnectorIntegrationModule
} from './integration';
import { CONNECTOR_SDK_PACKAGE_NAME, connectorSdkVersion } from './sdk-package';

/** Where the base image expects the customer integration (`index.js` and `package.json`). */
export const DEFAULT_CONNECTOR_INTEGRATION_DIRECTORY = '/app/integration';

/**
 * Loads the customer integration from a directory. Its package.json must declare the SDK as a peer
 * dependency, and the installed SDK must satisfy that range.
 */
export function loadConnectorIntegration(
  directory: string,
  sdkVersion: string = connectorSdkVersion()
): ConnectorIntegrationModule {
  if (!isAbsolute(directory)) throw new ConnectorIntegrationError('integration_module_invalid');
  const manifestPath = join(directory, 'package.json');
  if (!existsSync(manifestPath)) throw new ConnectorIntegrationError('integration_package_missing');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { peerDependencies?: Record<string, unknown> };
  const range = manifest.peerDependencies?.[CONNECTOR_SDK_PACKAGE_NAME];
  if (typeof range !== 'string' || range.trim() === '') throw new ConnectorIntegrationError('integration_sdk_range_missing');
  if (!satisfies(sdkVersion, range, { includePrerelease: true })) {
    throw new ConnectorIntegrationError('integration_sdk_range_unsatisfied');
  }
  const integrationModule: unknown = require(directory);
  assertConnectorIntegrationModule(integrationModule);
  return integrationModule;
}

export async function bootstrapConnectorIntegration(
  environment: Record<string, unknown> = process.env
): Promise<INestApplication> {
  const directory = typeof environment.CONNECTOR_INTEGRATION_DIR === 'string' && environment.CONNECTOR_INTEGRATION_DIR !== ''
    ? environment.CONNECTOR_INTEGRATION_DIR
    : DEFAULT_CONNECTOR_INTEGRATION_DIRECTORY;
  const app = await createConnectorRuntimeFromIntegration(loadConnectorIntegration(directory), environment);
  app.enableShutdownHooks();
  await app.listen(String(environment.PORT ?? 3100));
  return app;
}

if (require.main === module) {
  bootstrapConnectorIntegration().catch((error: unknown) => {
    const reason = error instanceof ConnectorIntegrationError
      ? error.code
      : `runtime_start_failed (${error instanceof Error ? error.message : String(error)})`;
    process.stderr.write(`Connector Runtime did not start: ${reason}\n`);
    process.exit(1);
  });
}
