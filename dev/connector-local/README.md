# Local Connector (development only)

Runs a customer repo's Connector integration on the local Connector Runtime, behind two HTTPS facades, the way a
customer deployment hosts it. `npm run local:start` does every step below; this page explains them.

```text
Assistant Backend
  -> https://connector-runtime.local.test:3443  -> Caddy -> http://host-local:3100 (Connector Runtime)

Connector Runtime
  -> https://customer-upstream.local.test:3444  -> Caddy -> LOCAL_UPSTREAM_TARGET (optional)
```

The runtime facade admits only `/health`, `/ready`, `/v1/connector/invocations` and `/v1/internal/connector-bindings`.

## Which customer runs locally

`dev/local-assistant/local-customer.mjs` selects a customer repo; its `deploy/<environment>/deploy-profile.json`
supplies every customer-specific value (context, Connector binding and credential profiles, upstreams, Active Packs,
manifests). The default is the fictional `examples/customer-company-x` (environment `demo`). To run another customer
folder, set `LOCAL_CUSTOMER_REPO` (absolute path, for example a customer's `assistant/` folder in its own repository)
and `LOCAL_CUSTOMER_ENVIRONMENT` in `dev/connector-local/.env`; the shell environment overrides them. Install the
customer folder's `connector/` dependencies first (`npm run connector:install` there).

Until Feature 018 adds a local environment for customer repos, the local stack has no fake identity provider or
customer API: services start and report ready, but a question that needs customer data reaches an upstream only if
`LOCAL_UPSTREAM_TARGET` points at one.

## 1. LAN address and hostnames

`dev/connector-local/.env` (from `.env.example`, ignored) holds the Mac's LAN address and the facade ports;
`local:start` keeps `LOCAL_LAN_IP` current. Do not use `127.0.0.1`: Connector destination readiness intentionally
refuses loopback. The managed `/etc/hosts` block maps both hostnames to that address.

`LOCAL_UPSTREAM_TARGET` (optional, `scheme://host[:port]`) is where the customer upstream facade forwards, for example
a local mock of the customer's API.

## 2. Project-scoped certificates

`local:start` creates `.local-secrets/connector-local/tls/local-facades.{crt,key}` with `mkcert` for both hostnames.
Do not add the mkcert CA to the macOS keychains; processes trust it only through `NODE_EXTRA_CA_CERTS`.

## 3. Integration build and authority material

```sh
npm --prefix apps/customer-connector-runtime run build
node dev/connector-local/build-integration.mjs
node dev/connector-local/generate-local-authority.mjs
```

`build-integration.mjs` compiles the customer repo's `connector/src` into `.local-state/connector-local/integration`
with its read-only manifests and `package.json`, and links `@ideaxpress/connector-sdk` to this
repository's Runtime build, like the Connector Runtime base image.

`generate-local-authority.mjs` writes `.local-secrets/connector-local/{runtime,backend,bridge}.env` from the deploy
profile, with the same mapping as `packages/deploy-kit/host-config.sh`, and creates distinct local Central and Bridge
binding keys. Each run rewrites the three files for the selected customer. Never print or commit them.

`dev/local-assistant/local-provision-customer.mjs` then writes the customer repo's provisioning bundle (Customer,
ToolDefinitions, Customer Tool policies) to the local database with deploy-kit's rules.

## 4. Start and verify

```sh
node --env-file=.local-secrets/connector-local/runtime.env dev/connector-local/start-runtime.mjs   # PORT=3100
docker compose --env-file dev/connector-local/.env -f dev/connector-local/docker-compose.yml up -d
curl --fail --cacert "$(mkcert -CAROOT)/rootCA.pem" https://connector-runtime.local.test:3443/ready
```

`start-runtime.mjs` loads the integration through the SDK bootstrap (`CONNECTOR_INTEGRATION_DIR`), so the Runtime
refuses to start when the configured manifests or credential profiles differ from what the integration ships.

## Production

A deployment uses `packages/deploy-kit` with the customer repo's deploy profile and the customer's Connector image;
nothing in this overlay (local CIDRs, local keys, facades) is part of it.
