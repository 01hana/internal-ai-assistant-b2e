# 客戶 repo 範例：company-x（虛構客戶）

`company-x` 是虛構的測試客戶，不對應任何真實客戶。這個目錄示範一個客戶 repo 的完整內容（design D3），新客戶可以照這個結構建立自己的 repo。

| 路徑 | 內容 |
|---|---|
| `assistant.config.json` | 設定檔位置（省略時使用下列標準位置） |
| `tools/<name>/<version>.json` | Tool 定義（只能唯讀） |
| `provision/<environment>.json` | provisioning bundle：Customer、Integration、HostApp 與 Tool 政策 |
| `deploy/<environment>/deploy-profile.json` | 該環境的部署值：Connector、credential profile、upstream、Active Pack 與體驗設定 |
| `capability-packs/`、`query-scope/`、`assistant-experience/` | Capability Pack、公司範圍詞彙、開場與 Quick Reply |
| `connector/` | Connector integration：只依賴 `@ideaxpress/connector-sdk` |

## 檢查設定

```bash
assistant validate .
```

新增 Tool 定義（或新版本）後執行 `assistant lock .`，把它加入 `tools/tools.lock.json` 並一起 commit。已鎖定的版本不能再改內容，要改請建立新的版本；`assistant validate` 會把內容不同的已鎖定定義列為錯誤。

## Connector

`connector/src/index.ts` 匯出 `createIntegration()`，回傳 bootstrap provider、credential provider、credential 套用方式、credential profile 與 manifest。這些值必須與 `deploy/<environment>/deploy-profile.json` 的 `connector.binding`、`connector.credentialProfiles`、`connector.manifestFiles` 一致，否則 Runtime 拒絕啟動。

```bash
cd connector
npm install --no-save <connector-sdk 與 connector-runtime-contract 的 tarball>   # 1.0.0 發布後改從 GitHub Packages 安裝
npm run build      # 編譯到 dist/，並複製 manifests/
npm test           # 以 connector-sdk/testing 檢查 manifest、credential profile 與 binding
docker build --build-arg CONNECTOR_BASE_IMAGE=assistant-connector-runtime:<版本> -t assistant-company-x-runtime .
```

核心 repo 的 `scripts/verify-example-connector.sh` 會在 repo 以外的乾淨目錄完整執行上述流程，並檢查容器的 `/ready`。
