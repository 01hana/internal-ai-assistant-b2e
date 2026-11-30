# deploy/demo（過渡期）

Feature 017 起，部署腳本、compose 與正式 provisioning 都在 [`packages/deploy-kit`](../../packages/deploy-kit/README.md)，所有客戶共用；新模 Demo 主機的客戶設定在 `customers/shinmone/deploy/demo/deploy-profile.json`、`customers/shinmone/provision/demo.json` 與 `customers/shinmone/tools/`。

本目錄只剩 `build-images.sh`：在開發機建置後端映像（Connector 為基底映像加上新模 integration）並匯出 tar 與 sha256。Feature 017 Phase 4 以 `scripts/release.sh` 取代後移除。

產生新模 Demo 主機的交付目錄：

```sh
bash deploy/demo/build-images.sh            # 產生 deploy/demo/assistant-backend-<TAG>.tar 與 .sha256
node packages/deploy-kit/prepare-delivery.mjs --customer customers/shinmone --environment demo \
  --out <空目錄> --images deploy/demo/assistant-backend-<TAG>.tar
```

本目錄下的 tar、部署紀錄與主機報告不進版控（見 `.gitignore`）。
