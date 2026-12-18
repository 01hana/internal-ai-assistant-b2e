#!/usr/bin/env node
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import process from 'node:process';

const require = createRequire(import.meta.url);
const script = require(resolve('apps/gateway/scripts/local-feature007-provision.cjs'));
const index = process.argv.indexOf('--jwks-uri');
const jwksUri = index >= 0 ? process.argv[index + 1] : undefined;

if (!jwksUri) {
  process.stderr.write('LOCAL_FEATURE007_TRANSIENT_TUNNEL_RECONCILED=NO\n');
  process.exit(1);
}
const dependencies = script.createRuntimeDependencies(process.env.DATABASE_URL);
// Reported on failure so local:start can say which check failed (status words only, no values).
let stage = 'LOCAL_AUTHORITY';
try {
  // The same Customer, Integration and HostApp that provisioning uses (from the generated bridge.env).
  const authority = script.loadLocalAuthority();
  stage = 'TUNNEL_JWKS';
  await script.executeLocalFeature007Provisioning({
    jwksUri, verifyOnly: true, authority, dependencies, environment: process.env
  });
  stage = 'LOCAL_PROFILE_MISSING';
  const [profile, profiles] = await Promise.all([
    dependencies.profileRepository.findById(authority.profileId),
    dependencies.profileRepository.findByIntegrationId(authority.integrationId)
  ]);
  // A profile that an earlier local:start for another customer disabled is still this customer's own profile.
  const activeOrLocallyDisabled = (profile?.enabled === true && profile.lifecycle === 'active') ||
    (profile?.enabled === false && profile.lifecycle === 'disabled');
  if (!profile || profiles.length !== 1 || profiles[0].id !== authority.profileId ||
      profile.integrationId !== authority.integrationId || profile.expectedIssuer !== authority.issuer ||
      profile.expectedAudience !== authority.audience || profile.algorithm !== authority.algorithm ||
      !activeOrLocallyDisabled || profile.version !== 1 ||
      (profile.replacesProfileId !== null && profile.replacesProfileId !== undefined)) {
    if (profile) stage = 'LOCAL_PROFILE_MISMATCH';
    throw new Error('local profile mismatch');
  }
  stage = 'PROFILE_UPDATE';
  const trustProfiles = dependencies.client.registeredUpstreamTrustProfile;
  await trustProfiles.update({
    where: { id: authority.profileId }, data: { jwksUri, enabled: true, lifecycle: 'active' }
  });
  // Every local customer's Bridge uses the same local issuer, and Gateway tries every active profile of an issuer,
  // failing closed when one is unreachable. Only the selected customer's profile stays active.
  stage = 'OTHER_LOCAL_PROFILES';
  const { count } = await trustProfiles.updateMany({
    where: { expectedIssuer: authority.issuer, expectedAudience: authority.audience, enabled: true, id: { not: authority.profileId } },
    data: { enabled: false, lifecycle: 'disabled' }
  });
  process.stdout.write(`LOCAL_FEATURE007_TRANSIENT_TUNNEL_RECONCILED=YES\nLOCAL_FEATURE007_OTHER_LOCAL_PROFILES_DISABLED=${count}\n`);
} catch {
  process.stderr.write(`LOCAL_FEATURE007_TRANSIENT_TUNNEL_RECONCILED=NO\nLOCAL_FEATURE007_RECONCILE_FAILED_AT=${stage}\n`);
  process.exitCode = 1;
}
finally { await dependencies.client.$disconnect().catch(() => undefined); }
