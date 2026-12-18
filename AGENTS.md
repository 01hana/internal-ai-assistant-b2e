<!-- SPECKIT START -->
For additional context about technologies to be used, project structure,
shell commands, and other important information, read the current plan
<!-- SPECKIT END -->

# Customer artifacts（客戶整合資料放置規則）

本 repo 只放通用產品（Core、Gateway、Identity Bridge、Connector Runtime、SDK、CLI、deploy-kit）。客戶專屬的設定與程式一律放在**客戶自己的 repo**，以已發布的產品套件與映像串接。新增或修改任何客戶整合時，Codex、Claude 與人工一律依此規則放置。

## 1. 客戶資料放在客戶 repo 的客戶資料夾

客戶資料夾可以是獨立 repo，也可以是客戶既有 repo 裡的一個子資料夾（例如後端 repo 的 `assistant/`）。結構固定，完整範例見 `examples/customer-company-x/`：

```
<客戶資料夾>/
  assistant.config.json   鎖定的產品版本（productVersion）
  README.md               客戶範圍（customerId / integrationId / hostApp）與負責人
  tools/<name>/<version>.json          唯讀 Tool 定義
  provision/<environment>.json         provisioning bundle（Customer、Integration、HostApp、Tool 與 Customer 政策）
  deploy/<environment>/deploy-profile.json  部署設定中客戶專屬的值
  capability-packs/<packId>/<version>.json  Capability Pack
  assistant-experience/<version>.json  問候語、Quick Replies、追問
  query-scope/                         公司範圍規則設定
  connector/                           Connector 程式、operation manifest、測試與 Dockerfile（以 @ideaxpress/connector-sdk 撰寫）
  docs/                                onboarding 紀錄：來源清單、業務語意目錄、Human Review 問題與結論、驗收紀錄
```

格式由 `packages/assistant-cli/schemas/` 定義，以 `assistant validate` 檢查。不進 repo 的內容：

| 內容 | 位置 |
| --- | --- |
| API 憑證 | 客戶端 credential provider；repo 只記錄 profile 名稱 |
| 主機的 env 與密碼 | 部署主機上；腳本與 compose 由 `packages/deploy-kit` 提供，所有客戶共用 |
| CustomerToolPolicy、權限對應、Customer／Integration 紀錄 | 資料庫；由 `provision/<environment>.json` 經 deploy-kit 的 `deploy.sh provision` 寫入 |

## 2. 本 repo 不得出現客戶專屬內容

在本 repo 的任何位置（程式、測試、腳本、設定、現行文件）：

- 不得新增真實客戶的名稱、詞彙或範例問句、API 路徑或回應欄位、權限或角色、主機位址。測試與範例一律使用合成客戶（`examples/customer-company-x/`、`test/fixtures/synthetic-customers/`）。
- 不得以 `customerId`、`integrationId`、`hostApp` 做 `if` / `switch` 分支。
- 本機與測試用的 Tool 定義放 `scripts/seed.ts`，只能是合成資料；註冊 Tool 不代表授權給任何客戶。
- 若接入某客戶「必須」修改產品（新的安全或執行機制、schema 變更），停下來提出架構審查，不要用客戶分支繞過；修改以通用功能發布新版本，客戶 repo 再升級。
- 例外：已凍結的 `specs/` 與 `docs/` 中標記為歷史紀錄的段落。

## 3. 業務語意的審核狀態

依 `docs/customer-onboarding/onboarding-guide.md`：

- AI 工具（Codex、Claude）可以產生 `AUTO_EXTRACTED`（從 Swagger / 原始碼抽出的技術事實）與 `AI_INFERRED`（推測的業務語意）內容。
- 只有標記為 `HUMAN_VERIFIED` 的語意可以寫進正式 Capability Pack、Tool 描述或 Connector 對應。
- AI 工具不得自行把任何項目標為 `HUMAN_VERIFIED`；不確定的項目標 `NEEDS_HUMAN_REVIEW` 並寫出具體的 Human Review 問題。
- 來源、審核人與日期記在客戶資料夾的 `docs/`。

## 4. 機密與資料

不得提交憑證、token、金鑰或真實客戶資料。憑證只記錄 reference 或 profile 名稱。`.local-secrets/`、`.local-state/` 不進版控，也不得引用其內容到文件中。

## 5. 新客戶接入流程

1. 在客戶 repo 建立客戶資料夾（可複製 `examples/customer-company-x/`），在 `README.md` 寫清楚客戶範圍與負責人，`assistant.config.json` 鎖定產品版本。
2. 依 `docs/customer-onboarding/onboarding-guide.md`、`capability-onboarding-checklist.md` 產出來源清單與語意目錄（放 `docs/`）。
3. 語意經 Human Review 後，才寫 `capability-packs/`、Tool 定義與 Connector。
4. 在客戶資料夾補齊測試：正向、反向、缺參數、不支援期間、追問、跨客戶隔離案例。
5. 驗證：`assistant validate`、客戶資料夾的測試與 Connector 映像建置；本機以 `LOCAL_CUSTOMER_REPO` 指向客戶資料夾執行 `npm run local:start`。

## 6. 程式寫法

- 新寫的程式、腳本與設定一律使用 ES Modules（`import` / `export`）；需要獨立執行的 JavaScript 腳本用 `.mjs`，不新增 `.cjs` 或 `require()`。
- 例外：工具只接受 CommonJS 的設定檔（例：`jest.config.cjs`），以及必須載入 CommonJS 編譯產物的既有腳本；改寫既有 `.cjs` 時，以 `createRequire` 或動態 `import()` 載入 CommonJS 產物，並實際執行驗證後再替換。
