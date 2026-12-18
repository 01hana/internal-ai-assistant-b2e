#!/usr/bin/env bash
# SC-004: a customer can build a Connector with only the packaged connector-sdk.
# Packs connector-sdk and connector-runtime-contract, installs them into a clean copy of
# examples/customer-company-x/connector (outside this repository), builds and tests it, builds its image on the
# Connector Runtime base image, then checks /ready and that a manifest mismatch is refused.
# Needs Docker, curl and network access to the npm registry.
#
#   scripts/verify-example-connector.sh
#   CONNECTOR_BASE_IMAGE=assistant-connector-runtime:<tag> scripts/verify-example-connector.sh   # reuse a base image
#   VERIFY_PORT=13100 (default) — host port for the /ready check
set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
EXAMPLE="$REPO/examples/customer-company-x"
PORT="${VERIFY_PORT:-13100}"
IMAGE="assistant-company-x-runtime:verify"
CONTAINER="verify-company-x-$$"
WORK="$(mktemp -d)"
cleanup() { docker rm -f "$CONTAINER" >/dev/null 2>&1 || true; rm -rf "$WORK"; }
trap cleanup EXIT
step() { printf '\n== %s\n' "$1"; }
fail() { printf 'verify-example-connector: FAIL — %s\n' "$1" >&2; exit 1; }

step "建置並打包 connector-runtime-contract、connector-sdk"
npm --prefix "$REPO/packages/connector-runtime-contract" run build
npm --prefix "$REPO/apps/customer-connector-runtime" run build:runtime
node "$REPO/scripts/pack-packages.mjs" "$WORK/packages" packages/connector-runtime-contract apps/customer-connector-runtime

step "在乾淨目錄安裝 tarball，建置並測試範例 connector"
cp -R "$EXAMPLE/connector" "$WORK/connector"
rm -rf "$WORK/connector/node_modules" "$WORK/connector/dist"
(cd "$WORK/connector" \
  && npm install --no-save --no-audit --no-fund "$WORK"/packages/*.tgz \
  && npm run build \
  && npm test)

step "建置映像"
if [ -z "${CONNECTOR_BASE_IMAGE:-}" ]; then
  CONNECTOR_BASE_IMAGE="assistant-connector-runtime:verify"
  docker build -f "$REPO/apps/customer-connector-runtime/Dockerfile" -t "$CONNECTOR_BASE_IMAGE" "$REPO"
fi
docker build --build-arg CONNECTOR_BASE_IMAGE="$CONNECTOR_BASE_IMAGE" -t "$IMAGE" "$WORK/connector"

step "啟動並檢查 /ready（環境由 deploy/demo/deploy-profile.json 產生）"
node "$REPO/scripts/example-connector-env.mjs" "$EXAMPLE" demo > "$WORK/connector.env"
docker run -d --name "$CONTAINER" --env-file "$WORK/connector.env" -p "127.0.0.1:$PORT:3100" "$IMAGE" >/dev/null
ready=""
for _ in $(seq 1 30); do
  ready="$(curl -fsS "http://127.0.0.1:$PORT/ready" 2>/dev/null || true)"
  case "$ready" in *'"productionReady":true'*) break ;; esac
  sleep 2
done
case "$ready" in
  *'"productionReady":true'*) echo "/ready: $ready" ;;
  *) docker logs "$CONTAINER" 2>&1 | tail -20; fail "/ready 沒有回報 productionReady: true（最後回應：${ready:-無}）" ;;
esac
docker rm -f "$CONTAINER" >/dev/null

step "manifest 設定與 integration 不符時拒絕啟動"
if output="$(docker run --rm --env-file "$WORK/connector.env" \
    -e 'CONNECTOR_MANIFEST_FILES=["/app/integration/other.manifest.json"]' "$IMAGE" 2>&1)"; then
  fail "manifest 不符時容器沒有失敗"
fi
case "$output" in
  *manifest_configuration_mismatch*) echo "已拒絕：manifest_configuration_mismatch" ;;
  *) echo "$output" | tail -5; fail "預期 manifest_configuration_mismatch" ;;
esac

printf '\nverify-example-connector: PASS\n'
