import { BlockList, isIP } from 'node:net';

export interface JwksSourceRegistrationPolicy { validate(value: string): void; }

export class ProductionJwksSourceRegistrationPolicy implements JwksSourceRegistrationPolicy {
  validate(value: string): void {
    let url: URL;
    try { url = new URL(value); } catch { throw new JwksSourcePolicyError(); }
    const host = normalizeHost(url.hostname);
    if (url.protocol !== 'https:' || url.username || url.password || url.hash || !host || host === 'localhost' || host.endsWith('.localhost') || isIP(host)) throw new JwksSourcePolicyError();
  }
}

/**
 * Local development only (`npm run local:start`): the Gateway reads the JWKS served on this machine instead of a public
 * tunnel. Accepted only with NODE_ENV development or test; any other NODE_ENV refuses to start the Gateway.
 */
export const LOCAL_LOOPBACK_JWKS_FLAG = 'GATEWAY_LOCAL_LOOPBACK_JWKS_ENABLED';

export function localLoopbackJwksEnabled(environment: Readonly<Record<string, unknown>>): boolean {
  const value = environment[LOCAL_LOOPBACK_JWKS_FLAG];
  if (value === undefined || value === '' || value === 'false') return false;
  if (value !== 'true' || (environment.NODE_ENV !== 'development' && environment.NODE_ENV !== 'test')) throw new JwksSourcePolicyError();
  return true;
}

/** Exactly http://127.0.0.1:<port>/<path>: no other host, credentials, query or fragment. */
export function isLocalLoopbackJwksUri(value: string): boolean {
  let url: URL;
  try { url = new URL(value); } catch { return false; }
  return url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.port !== '' && !url.username && !url.password &&
    !url.search && !url.hash;
}

export class LocalLoopbackJwksSourceRegistrationPolicy implements JwksSourceRegistrationPolicy {
  validate(value: string): void {
    if (isLocalLoopbackJwksUri(value)) return;
    new ProductionJwksSourceRegistrationPolicy().validate(value);
  }
}

/** The registration policy for this environment: the production rules, plus the local loopback JWKS when enabled. */
export function jwksSourcePolicyFor(environment: Readonly<Record<string, unknown>>): JwksSourceRegistrationPolicy {
  return localLoopbackJwksEnabled(environment) ? new LocalLoopbackJwksSourceRegistrationPolicy() : new ProductionJwksSourceRegistrationPolicy();
}

const blocked = new BlockList();
for (const [address, prefix, family] of [
  ['0.0.0.0', 8, 'ipv4'], ['10.0.0.0', 8, 'ipv4'], ['100.64.0.0', 10, 'ipv4'], ['127.0.0.0', 8, 'ipv4'], ['169.254.0.0', 16, 'ipv4'], ['172.16.0.0', 12, 'ipv4'], ['192.0.0.0', 24, 'ipv4'], ['192.0.2.0', 24, 'ipv4'], ['192.168.0.0', 16, 'ipv4'], ['198.18.0.0', 15, 'ipv4'], ['198.51.100.0', 24, 'ipv4'], ['203.0.113.0', 24, 'ipv4'], ['224.0.0.0', 4, 'ipv4'],
  ['::', 128, 'ipv6'], ['::1', 128, 'ipv6'], ['fc00::', 7, 'ipv6'], ['fe80::', 10, 'ipv6'], ['ff00::', 8, 'ipv6']
] as const) blocked.addSubnet(address, prefix, family);

export function assertPublicDestination(addresses: readonly string[]): void {
  if (!addresses.length || addresses.some((address) => !isPublicAddress(address))) throw new JwksSourcePolicyError();
}

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (!family) return false;
  return !blocked.check(address, family === 4 ? 'ipv4' : 'ipv6');
}

function normalizeHost(host: string): string { return host.toLowerCase().replace(/\.+$/, '').replace(/^\[|\]$/g, ''); }
export class JwksSourcePolicyError extends Error { constructor() { super('JWKS source policy cannot be satisfied.'); this.name = 'JwksSourcePolicyError'; } }
