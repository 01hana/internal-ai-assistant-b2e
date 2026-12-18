// Starts the local Connector Runtime the way the base image does: it loads the integration built by
// build-integration.mjs from CONNECTOR_INTEGRATION_DIR (set in the generated runtime.env).
import 'reflect-metadata';
import process from 'node:process';
import sdk from '../../apps/customer-connector-runtime/dist/src/sdk/index.js';

const { bootstrapConnectorIntegration, ConnectorIntegrationError } = sdk;
try {
  await bootstrapConnectorIntegration(process.env);
} catch (error) {
  const reason = error instanceof ConnectorIntegrationError ? error.code : error instanceof Error ? error.message : String(error);
  process.stderr.write(`Local Connector Runtime did not start: ${reason}\n`);
  process.exit(1);
}
