# deploy/demo（過渡期，Phase 5 移除）

部署腳本、compose 與 provisioning 在 [`packages/deploy-kit`](../../packages/deploy-kit/README.md)；產品映像由 `scripts/release.mjs` 發布到 `ghcr.io/ideaxpress`。新模 Demo 主機的客戶設定仍在 `customers/shinmone/`，直到新模設定搬出核心 repo（Phase 5）。

新模 Demo 的交付（`<version>` 為已發布的產品版本）：

```sh
# 1. 新模 Connector 映像：已發布的 Connector Runtime 基底映像加上新模 integration
docker buildx build --platform linux/amd64 --load \
  --build-arg CONNECTOR_BASE_IMAGE=ghcr.io/ideaxpress/assistant-connector-runtime:<version> \
  -f apps/customer-connector-runtime/integrations/shinmone/Dockerfile -t assistant-shinmone-runtime:<version>-amd64 .
# 2. 產品映像加上新模 Connector 映像，匯出成 deploy.sh 使用的 tar 與 sha256
node packages/deploy-kit/export-images.mjs <version> assistant-shinmone-runtime deploy/demo
# 3. 交付目錄
node packages/deploy-kit/prepare-delivery.mjs --customer customers/shinmone --environment demo \
  --out <空目錄> --images deploy/demo/assistant-backend-<version>.tar
```

主機的 `compose.env` 設 `DEMO_IMAGE_TAG=<version>`。本目錄下的 tar、部署紀錄與主機報告不進版控（見 `.gitignore`）。
