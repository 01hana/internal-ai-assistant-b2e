# 版本與相容性

AI 助理以單一產品版本號發布：同一個版本的 npm 套件與映像一起建置、一起發布（`scripts/release.mjs`），客戶以這個版本號鎖定整套產品。

## 產品版本號

- 採嚴格 semver（`MAJOR.MINOR.PATCH`，可加 `-rc.1` 這類 pre-release），從 `1.0.0` 開始。
- 下列產物共用同一個版本號：

  | 產物 | 位置 |
  | --- | --- |
  | `@ideaxpress/connector-sdk`、`@ideaxpress/connector-runtime-contract`、`@ideaxpress/internal-identity-contract`、`@ideaxpress/assistant-cli`、`@ideaxpress/deploy-kit` | `npm.pkg.github.com` |
  | `assistant-core`、`assistant-gateway`、`assistant-identity-bridge`、`assistant-connector-runtime`（基底） | `ghcr.io/ideaxpress` |

  位置集中在 `packages/deploy-kit/registry.json`。
- 已發布的版本號不會被覆蓋，也不會重複使用。發布中途失敗、已推送部分產物時，該版本號作廢，改發下一個版本。
- 每一版的變更記在 [`CHANGELOG.md`](CHANGELOG.md)，破壞相容的變更列在該版的「破壞相容」。

| 版本號 | 何時升 | 客戶要做什麼 |
| --- | --- | --- |
| MAJOR | 下表任一合約出現不相容的變更 | 依 CHANGELOG「破壞相容」修改設定或 Connector 後再升級 |
| MINOR | 新增功能，既有的設定、Connector 與部署不需修改 | 可直接升級 |
| PATCH | 只修正錯誤，行為與合約不變 | 可直接升級 |

## 合約與升版規則

客戶依賴的是下列合約。「不相容」指升級後，原本有效的客戶檔案或程式會被拒絕、無法建置，或行為改變。

| 合約 | 客戶端依賴它的地方 | 升 MAJOR | 升 MINOR |
| --- | --- | --- | --- |
| `connector-sdk` 的公開入口（`.` 與 `./testing` 匯出的型別與函式） | `connector/src`、`connector/test` | 移除或改名匯出、改變參數或回傳結構、改變既有行為 | 新增匯出或選填參數 |
| Integration 進入點：`createIntegration()` 的回傳結構、`/app/integration` 的目錄內容（`index.js`、帶 `connector-sdk` peerDependency 的 `package.json`）、啟動時與部署設定的一致性檢查 | `connector/` 與 Connector 映像 | 任何會讓既有 integration 無法載入或被拒絕啟動的變更 | 新增選填的回傳欄位 |
| Connector manifest（`connector-runtime-contract` 的格式與驗證） | `connector/manifests/` | 新增必填欄位、移除欄位、改變欄位意義或驗證變嚴 | 新增選填欄位 |
| 設定檔格式（`assistant-cli` 的 JSON Schema 與核心 parser）：`assistant.config.json`、Tool 定義、provisioning bundle、deploy profile、Capability Pack、query-scope、體驗設定 | 客戶設定資料夾的所有設定檔 | 既有有效的檔案驗證失敗或被解讀成不同意思 | 新增選填欄位或新的檔案種類 |
| 部署介面：映像的環境變數、埠與掛載路徑，`deploy-kit` 的 `compose.env` 變數與 `deploy.sh`／`host-*.sh` 指令 | 主機的 `compose.env`、各服務 env 與部署程序 | 移除或改名變數與指令、改變其意義、需要新的必填變數 | 新增選填變數或新指令 |
| 對前端的 HTTP API（Gateway 公開路由與回應） | 宿主系統前端與前端 SDK | 移除路由或欄位、改變既有欄位意義 | 新增路由或回應欄位 |

不屬於對外合約、只要求同一部署使用同一版本的部分：

- Core、Gateway、Identity Bridge、Connector Runtime 之間的 wire 格式、service auth 與 `internal-identity-contract`。
- 因此同一個部署裡所有映像必須是同一個產品版本：`deploy.sh` 以同一個 `DEMO_IMAGE_TAG` 啟動全部服務，`export-images` 也以該版本號匯出；客戶的 Connector 映像必須以同版本的 `assistant-connector-runtime` 為基底重新建置。
- 資料庫 migration 隨 Core 升級執行，`deploy.sh upgrade` 會先備份。降版前先評估 schema 相容性；不相容時以升級前的備份與舊映像還原，不倒退 migration（見 `packages/deploy-kit/README.md`）。

## 客戶如何鎖定版本

客戶設定資料夾（獨立的客戶 repo，或既有 repo 的 `assistant/` 子資料夾）中，下列位置必須是同一個產品版本：

| 位置 | 寫法（以 `1.0.0` 為例） |
| --- | --- |
| `assistant.config.json` | `"productVersion": "1.0.0"` |
| `package.json`（`@ideaxpress/assistant-cli`、`@ideaxpress/deploy-kit`） | 精確版本 `"1.0.0"`，並 commit `package-lock.json` |
| `connector/package.json` | `peerDependencies` 寫 `"@ideaxpress/connector-sdk": "^1.0.0"`；開發時安裝的 `devDependencies` 寫精確版本 `"1.0.0"` |
| `connector/Dockerfile` 的基底映像 | `CONNECTOR_BASE_IMAGE=ghcr.io/ideaxpress/assistant-connector-runtime:1.0.0` |
| 主機 `compose.env` | `DEMO_IMAGE_TAG=1.0.0` |

`.npmrc` 只寫 `@ideaxpress:registry=https://npm.pkg.github.com`；token（`read:packages`）放在各自電腦的 `~/.npmrc`，不進 repo。目前沒有自動檢查上述位置是否一致，升級時逐一確認。

無法連線 registry 的客戶，改以檔案交付：npm 套件用 `release.mjs publish` 留在 `.release/<version>/npm/` 的 tarball，映像用 `export-images` 匯出的 tar 與 sha256。

## 升級步驟

1. 讀 `CHANGELOG.md` 中目前版本之後的每一版；有「破壞相容」時，先依說明修改設定或 Connector。
2. 把上表各位置改成新版本，`npm install`。
3. `assistant validate`，以及 `connector` 的 `npm test`、`npm run build`。
4. 以新版本的基底映像重建 Connector 映像。
5. 部署：主機連得到 registry 時直接拉映像；否則以 `export-images <新版本> <Connector 映像>` 產生 tar，再執行 `deploy.sh upgrade`。
6. 在該環境回歸驗證（Demo 主機的固定問題集；Feature 018 起為 `assistant eval`）。

想先在單一客戶試用的新版本，以 pre-release 發布（例如 `1.1.0-rc.1`）；正式版另發 `1.1.0`，不沿用 rc 的版本號。
