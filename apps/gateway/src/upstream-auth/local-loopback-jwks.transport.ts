import { request } from 'node:http';
import { isLocalLoopbackJwksUri } from './jwks-source-policy';
import { JWKS_TIMEOUT_MS, JwksTransportError, readJwksDocument, type JwksDocument, type JwksResponse, type JwksTransport } from './jwks-transport.adapter';

type LoopbackRequestFn = (url: URL, signal: AbortSignal) => Promise<JwksResponse>;

/**
 * Local development only (`npm run local:start`, see localLoopbackJwksEnabled): reads a JWKS served on this machine at
 * exactly http://127.0.0.1:<port>, with the same response checks. Every other source goes to the hardened transport
 * unchanged. The Gateway uses this wrapper only when the local loopback flag is enabled.
 */
export class LocalLoopbackJwksTransport implements JwksTransport {
  private readonly loopbackRequest: LoopbackRequestFn;
  private readonly timeoutMs: number;
  constructor(private readonly hardened: JwksTransport, dependencies: Readonly<{ timeoutMs?: number; request?: LoopbackRequestFn }> = {}) {
    this.loopbackRequest = dependencies.request ?? nodeLoopbackRequest;
    this.timeoutMs = dependencies.timeoutMs ?? JWKS_TIMEOUT_MS;
  }

  async fetch(value: string): Promise<JwksDocument> {
    if (!isLocalLoopbackJwksUri(value)) return this.hardened.fetch(value);
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), this.timeoutMs);
    try {
      return await readJwksDocument(await this.loopbackRequest(new URL(value), abort.signal), abort.signal);
    } catch {
      throw new JwksTransportError();
    } finally {
      clearTimeout(timer);
    }
  }
}

function nodeLoopbackRequest(url: URL, signal: AbortSignal): Promise<JwksResponse> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new JwksTransportError());
    const req = request(url, { timeout: JWKS_TIMEOUT_MS, headers: { accept: 'application/json, application/jwk-set+json' } },
      (response) => resolve({ statusCode: response.statusCode ?? 0, headers: response.headers, body: response }));
    signal.addEventListener('abort', () => req.destroy(new JwksTransportError()), { once: true });
    req.once('timeout', () => req.destroy(new JwksTransportError()));
    req.once('error', () => reject(new JwksTransportError()));
    req.end();
  });
}
