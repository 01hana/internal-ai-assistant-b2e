// The customer repo the local stack runs. Its deploy profile provides every customer-specific value (context,
// Connector binding and credential profiles, upstreams, Active Packs, company scope policies, manifests), so the local tooling itself holds
// none. Defaults to the fictional company-x example; set LOCAL_CUSTOMER_REPO / LOCAL_CUSTOMER_ENVIRONMENT (in the
// ignored dev/connector-local/.env, or the shell environment, which wins) to run another customer repo, for example
// a customer's assistant/ folder in its own repository.
import { existsSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import process from 'node:process';
import { parseEnv } from 'node:util';
import { LocalAssistantError, ROOT } from './local-lib.mjs';

export const DEFAULT_LOCAL_CUSTOMER_REPO = 'examples/customer-company-x';
export const DEFAULT_LOCAL_CUSTOMER_ENVIRONMENT = 'demo';

/** The local customer settings: dev/connector-local/.env, overridden by the shell environment. */
export function localCustomerSettings(shell = process.env, overlayPath = join(ROOT, 'dev/connector-local/.env')) {
  let overlay = {};
  try { overlay = parseEnv(readFileSync(overlayPath, 'utf8')); } catch { /* no local overlay yet */ }
  const pick = (name) => shell[name] || overlay[name] || undefined;
  return { LOCAL_CUSTOMER_REPO: pick('LOCAL_CUSTOMER_REPO'), LOCAL_CUSTOMER_ENVIRONMENT: pick('LOCAL_CUSTOMER_ENVIRONMENT') };
}

export function loadLocalCustomer(environment = localCustomerSettings()) {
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
    queryScopePolicyPaths: Object.freeze((profile.core.queryScopePolicies ?? []).map((policy) => join(repo, policy.source))),
    connectorSource: join(repo, 'connector'),
    manifestSources: Object.freeze(profile.connector.manifestFiles.map((file) => join(repo, 'connector', 'manifests', basename(file))))
  });
}
