// The customer repo the local stack runs. Its deploy profile provides every customer-specific value (context,
// Connector binding and credential profiles, upstreams, Active Packs, manifests), so the local tooling itself holds
// none. Defaults to the fictional company-x example; set LOCAL_CUSTOMER_REPO / LOCAL_CUSTOMER_ENVIRONMENT to run
// another customer repo.
import { existsSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import process from 'node:process';
import { LocalAssistantError, ROOT } from './local-lib.mjs';

export const DEFAULT_LOCAL_CUSTOMER_REPO = 'examples/customer-company-x';
export const DEFAULT_LOCAL_CUSTOMER_ENVIRONMENT = 'demo';

export function loadLocalCustomer(environment = process.env) {
  const repo = resolve(ROOT, environment.LOCAL_CUSTOMER_REPO || DEFAULT_LOCAL_CUSTOMER_REPO);
  const environmentName = environment.LOCAL_CUSTOMER_ENVIRONMENT || DEFAULT_LOCAL_CUSTOMER_ENVIRONMENT;
  const profilePath = join(repo, 'deploy', environmentName, 'deploy-profile.json');
  const bundlePath = join(repo, 'provision', `${environmentName}.json`);
  if (!existsSync(profilePath) || !existsSync(bundlePath)) {
    throw new LocalAssistantError('LOCAL_ENV_INVALID',
      `The local customer repo needs deploy/${environmentName}/deploy-profile.json and provision/${environmentName}.json (${repo}).`);
  }
  const profile = JSON.parse(readFileSync(profilePath, 'utf8'));
  const { customerId, integrationId, hostApp, connectorInstanceId } = profile.context;
  return Object.freeze({
    repo, environment: environmentName, profilePath, bundlePath,
    context: Object.freeze({ customerId, integrationId, hostApp, connectorInstanceId }),
    connector: profile.connector,
    capabilityPackPaths: Object.freeze(profile.core.capabilityPacks.map((pack) => join(repo, pack.source))),
    connectorSource: join(repo, 'connector'),
    manifestSources: Object.freeze(profile.connector.manifestFiles.map((file) => join(repo, 'connector', 'manifests', basename(file))))
  });
}
