# Tasks: Feature 017 — Customer Repo Separation

**Spec**: [`spec.md`](./spec.md)　**Design**: [`design.md`](./design.md)　**Plan**: [`plan.md`](./plan.md)
**Status**: 進行中

## Phase 0 — 基線與 Connector SDK

- [x] T001 `specs/README.md` 登記 017；`.specify/feature.json` 指向 017。
- [x] T002 `apps/customer-connector-runtime/src/sdk/index.ts` 與 `sdk/testing.ts`：依 design D2 匯出公開介面；runtime 的 `package.json` 設定 `name: @internal-ai-assistant/connector-sdk`，`exports` 只開放 `.` 與 `./testing`；新增架構測試 `sdk-boundary.spec.ts`（integration 與 examples 不得 import `src/`）。
- [x] T003 新模 integration（`integrations/shinmone/*.ts`）與其 5 支測試改為只 import `connector-sdk` 與 `connector-sdk/testing`；補齊 SDK 缺少的匯出。新增 `createIntegration(environment)`，把 `production.main.ts` 的 tool mode 與設定比對移進去。
- [x] T004 基底映像：`dist/sdk/bootstrap.js`（載入 `/app/integration/index.js`、比對 manifest 與 credential profile、fail closed）；`Dockerfile` 移除 integrations 的 COPY 與寫死的 CMD；加上 SDK 範圍檢查。bootstrap 的單元測試涵蓋：缺少 integration、缺少 `createIntegration`、設定不符、SDK 範圍不符。暫時保留一份新模映像的 Dockerfile（`FROM` 基底映像），供 Gate 0 驗證。
- [x] T005 **Gate 0**（使用者於 Mac）：runtime 全部測試、typecheck、lint；建置基底映像與新模映像，啟動新模映像並確認 `/ready` 的 `productionReady: true`；確認容器內只有一份 SDK。`FEATURE017_GATE_0=PASS`

**Phase 0 執行證據（2026-11-30，VM）**：

- T002：`src/sdk/index.ts`（credential、binding、manifest 型別與函式，`createCustomerConnectorRuntimeApplication`，integration 合約 `ConnectorIntegration`／`ConnectorIntegrationModule`／`createConnectorRuntimeFromIntegration`／`ConnectorIntegrationError`，以及 Connector 合約中 integration 會用到的型別）、`src/sdk/testing.ts`（registry、readiness、bounded JSON、response extractor、合約 parser、`validRuntimeEnvironment`；fixture 由 `test/fixtures` 移到 `src/sdk/testing/`，原位置改為重新匯出）。runtime 套件改名為 `@internal-ai-assistant/connector-sdk`，版本 `1.0.0-alpha.0`，`exports` 只有 `.`、`./testing`、`./package.json`；tsconfig `paths` 與 jest `moduleNameMapper`（runtime 與根目錄）指向 `src/sdk`，建置後由 Node 的 package self-reference 解析到 `dist/src/sdk`。新增相依 `semver`（SDK 範圍檢查）。架構測試 `test/architecture/sdk-boundary.spec.ts`：`exports` 只開放三個入口；`integrations/`、`examples/`，以及 `test/integrations/` 中 import integration 的測試，不得 import `src/` 或合約套件。
- T003：新模 integration 與 5 支測試只 import `connector-sdk`／`connector-sdk/testing`；SDK 不需額外補匯出。`shinmone-runtime.registration.ts` 新增 `createIntegration(environment)`（只允許 `kpistats-demo`），`production.main.ts` 刪除，`shinmone-production-bootstrap.spec.ts` 改以 `createConnectorRuntimeFromIntegration` 建立。
- T004：`src/sdk/bootstrap.ts`：`loadConnectorIntegration(directory)` 依序檢查絕對路徑、`package.json`、`peerDependencies` 的 SDK 範圍（`semver.satisfies`，含 prerelease）、`createIntegration`；`createConnectorRuntimeFromIntegration` 檢查 integration 形狀，以及 `CONNECTOR_MANIFEST_FILES`、`CONNECTOR_CREDENTIAL_PROFILES_JSON` 與宣告完全一致；任一失敗以錯誤碼結束（fail closed）。integration 目錄預設 `/app/integration`，可用 `CONNECTOR_INTEGRATION_DIR` 覆寫。基底 `Dockerfile` 不再 COPY integrations，CMD 為 `dist/src/sdk/bootstrap.js`，並建立 `/app/node_modules/@internal-ai-assistant/connector-sdk` 連結到 runtime。暫時的新模映像：`integrations/shinmone/Dockerfile`（`FROM ${CONNECTOR_BASE_IMAGE}`，只放 KPIStats manifest，`/app/integration` 唯讀）與 `connector.package.json`（jose 5.10.0、SDK peer `^1.0.0-0`）。`deploy/demo`：`compose.yaml` 改用新模 Dockerfile，`build-images.sh` 先建基底再建新模（同一 TAG），`host-config.sh` 的 manifest 路徑改為 `/app/integration/kpistats-six-metric.demo.manifest.json`（Demo 主機的 `connector.env` 要在 Phase 5 切換時一起更新）。測試 `test/sdk/connector-integration-bootstrap.spec.ts`（8 tests：版本、載入成功、相對與缺少目錄、缺少或不符的 SDK 範圍、缺少 `createIntegration`、形狀錯誤、manifest／credential profile 不符、宣告一致時建立 Runtime）。
- Gate 0 第 1 輪（Codex，2026-11-30）修正：(1) Mac 上 runtime 有自己的 `node_modules`，根目錄 typecheck 與 jest 同時載入兩份 Nest（TS2322）→ 根目錄 `tsconfig.spec.json` `paths` 與 jest `moduleNameMapper` 固定使用根目錄的 `@nestjs/*`；(2) Nest CLI 把 SDK 的 `paths` 改寫成 `../../src/sdk/index.ts` → runtime `tsconfig.json` 只含 `src/`、不設 SDK alias，新模以 `tsconfig.integrations.json`（SDK 指向 `dist/src/sdk/*.d.ts`）用 tsc 編譯，scripts 改為 `build:runtime`、`build:integrations`；SDK alias 只留在 `tsconfig.test.json`；(3) 新模 Dockerfile `--omit=peer` 仍向 registry 查 SDK → 改 `--legacy-peer-deps`；基底 Dockerfile 改用 `build:runtime`。
- VM 驗證：runtime typecheck、根目錄 `tsconfig.spec.json` typecheck、eslint 通過；runtime 全部 44 suites／468 tests 通過（原 458，加 10）；根目錄 `shinmone-kpistats-staged-config`、`shinmone-reference-boundary.guard`、`connectors-module` 通過，`shinmone-reference-vertical` 需要 PostgreSQL，由 Gate 0 在 Mac 執行。以編譯後的 dist 模擬容器配置（SDK 經連結、新模放在獨立的 integration 目錄、manifest 唯讀）啟動：`productionReady: true`，integration 解析到的 SDK 與 runtime 為同一份。

- T005 Gate 0（Codex 於 Mac，2026-11-30，共 4 輪，說明見 `gates/gate-0.md`）：runtime lock 檔更新（`semver`）；runtime typecheck、44 suites／468 tests；根目錄 typecheck、lint；`customers/shinmone` 158 tests（含 PostgreSQL 的 `shinmone-reference-vertical`）；全套 253 suites／2289 tests 通過（311 skipped）。基底映像單獨啟動回報 `integration_package_missing`；新模映像建置成功，`/app/integration` 唯讀、只安裝 jose、SDK 只有一份；以測試 fixture 啟動 `/ready` 為 `productionReady: true`、health `healthy`；manifest 設定不符時回報 `manifest_configuration_mismatch`。第 1 輪的 Nest 重複載入、Nest CLI 改寫 SDK 路徑、`--omit=peer` 查 registry，與第 2 輪 Dockerfile 漏 COPY `tsconfig.integrations.json` 已修正（見上方 Phase 0 證據）；第 2 輪全套一次 `Parse Error: Expected HTTP/`（`shinmone-kpistats-demo-http`）於第 3 輪單獨 2 次、全套 1 次皆通過，判定為平行執行的偶發。第 3 輪 Mac 主機 3100 被占用，第 4 輪改用 13100。`FEATURE017_GATE_0=PASS`。

## Phase 1 — Tool 定義、provisioning 與 deploy-kit

- [ ] T006 JSON Schema：Tool 定義（`operation` 只能是 `read`）與 provisioning bundle（customer、integration、hostApp、TrustProfile、Tool 清單、CustomerToolPolicy），放在 `packages/assistant-cli/schemas/`。
- [ ] T007 `packages/deploy-kit/provision/provision.cjs`：由 `deploy/demo/provision/provision.cjs` 改為通用版，讀取 bundle 與 Tool 定義檔；以 checksum 判斷「無變更／拒絕同版本不同內容」；拒絕非唯讀 Tool；保留 `check`／`prepare`／`activate-key` 與「先檢查衝突再寫入」。測試加入原新模本機 provisioning 的安全情境：idempotent、其他 Integration 啟用時拒絕、NULL session 守門。
- [ ] T008 `packages/deploy-kit`：搬入 `deploy.sh`、`host-init.sh`、`host-inspect.sh`、`db-tunnel.sh`、基底 `compose.yaml`、`compose.images.yaml`、`config/*.env.example`。新模的值（compose 名稱、connector 映像、`SHINMONE_RUNTIME_TOOL_MODE`、`host-config.sh` 的新模設定）改由 compose override 與 env 提供；`deploy.sh preflight` 在主機已有部署時，檢查 compose project 名稱與 volume 是否與現有部署一致。新增通用版 `prepare-delivery`，以及 `export-images <version>`（tar＋sha256）。
- [ ] T009 `scripts/seed.ts` 移除 `SHINMONE_REFERENCE_TOOL_DEFINITION` 與 `SHINMONE_ADDITIONAL_PERIOD_TOOL_DEFINITIONS`，改為合成客戶的 Tool（合成客戶的其他 fixture 在 T015 建立；這裡先建立 Tool 定義檔）。
- [ ] T010 **Gate 1**（使用者於 Mac）：provisioning 測試；本機以 deploy-kit 加上合成客戶 bundle 跑 `check` → `prepare` → 再次 `check` 回報無變更；typecheck、lint。`FEATURE017_GATE_1=`

## Phase 2 — `assistant-cli validate`

- [ ] T011 `packages/assistant-cli`：以 tsup 打包核心的 pack parser、query-scope 解析、體驗設定 parser 與 validator、manifest 驗證；`assistant validate [dir]` 依 `assistant.config.json` 尋找檔案；輸出 `<檔案>:<JSON pointer> <錯誤碼> <訊息>`，有錯誤時以 1 結束，支援 `--json`。validator 打包有困難時，把規則抽成純函式（design D5）。
- [ ] T012 交叉檢查：bundle 引用的 Tool 檔案存在；Pack binding 指向的 Tool 名稱與版本都有定義檔；體驗設定引用的能力存在於 Active Pack 且為 active。
- [ ] T013 測試：合成客戶的設定全部通過；每一類檔案各準備一份故意寫錯的版本，確認錯誤碼與位置；以新模目前的檔案執行，全部通過。
- [ ] T014 **Gate 2**：CLI 測試、typecheck、lint；在核心 repo 以外的目錄安裝打包後的 CLI tarball 並執行。`FEATURE017_GATE_2=`

## Phase 3 — 合成客戶與核心測試遷移

**3A：合成客戶與既有核心測試**

- [ ] T015 `test/fixtures/synthetic-customers/`：`customer-acme`、`customer-globex` 的 Pack、query-scope（合成詞彙）、體驗設定、Tool 定義、bundle；內容全部虛構（design D8）。`examples/connector-acme/`：只依賴 `connector-sdk` tarball 的 integration 與 manifest；腳本 `scripts/verify-example-connector.sh` 在乾淨目錄安裝 tarball、編譯、以基底映像啟動並檢查 `/ready`。
- [ ] T016 讀取新模 Pack 或 fixture 的核心測試改用合成客戶（design D11 第三張表第一列）；`test/support/feature011-direct.fixture`、`us1-test-app.helper` 改為不引用新模。

**3B：新模測試改寫為核心合成客戶測試**

- [ ] T017 依 design D11 第一張表，改寫：`kpistats-demo-http`、`kpistats-postgres-http`、`connector-deployment`、`permission-company-gap`、`trust-negative` 的引擎行為、`assistant-experience` 的 Core 行為、`kpistats-demo` 的 Result Policy；`reference-vertical` 改以 `examples/connector-acme` 進行。在 `design.md` 附錄記錄每個原本的 `it` 對應到的新測試，或標記為 018 eval。

**3C：字串與本機工具**

- [ ] T018 Gateway、Identity Bridge、`connector-runtime-contract`、runtime `diagnostics` 測試中的新模 ID 改為合成客戶 ID；`dev/local-assistant` 移除 `local-shinmone-mode.mjs`，預設使用 `customer-acme`；`dev/connector-local` 同上。
- [ ] T019 **Gate 3**（使用者於 Mac）：全套測試（含 DB 測試）、typecheck、lint；`scripts/verify-example-connector.sh` 通過；確認 D11 對照的每一項都已落地或標記為 018。`FEATURE017_GATE_3=`

## Phase 4 — 發布 1.0.0

- [ ] T020 `scripts/release.sh <version>`（design D7）：檢查工作區與版本、更新各套件版本、建置、以 buildx 建置 amd64 映像、推送映像與 npm 套件、寫入 CHANGELOG、建立 tag；任一步驟失敗即作廢該版本號。各套件 `publishConfig` 指向 npm.pkg.github.com；registry 位置集中在一個設定。
- [ ] T021 `docs/release/compatibility.md`（版本規則、各合約的升版規則、客戶 repo 如何鎖定與升級）與 `docs/release/CHANGELOG.md`。
- [ ] T022 **Gate 4**（使用者於 Mac）：執行 `release.sh 1.0.0`；在另一個沒有核心原始碼的目錄，只用 GitHub 帳號 `npm install` 全部套件、`docker pull` 全部映像，並以 `examples/connector-acme` 的複本完成建置。`FEATURE017_GATE_4=`

## Phase 5 — 新模 repo 與 Demo 切換

- [ ] T023 使用者在 GitHub 建立 private repo `assistant-customer-shinmone`。依 design D1 搬入內容；connector 與其測試只依賴 `1.0.0` 的 SDK；把 D11 中「新模 repo」的項目寫成資料測試與 connector 測試；npm scripts 執行 validate、test、映像建置；README 註明過渡期的驗證方式。
- [ ] T024 Demo 主機切換（使用者執行）：
  1. 記錄搬遷前的回歸題組結果：KPIStats today／thisWeek／thisMonth、追問、跨公司拒絕、權限不足、比較兩期間拒絕；
  2. 以新模 repo 與 deploy-kit 產生交付目錄；compose override 保留原本的 project 名稱與 volume（沿用現有資料庫與資料）；
  3. provisioning `check` 必須回報無變更；
  4. rollout 切換映像，重跑題組，比對回答、拒答原因與 audit 事件類型；
  5. 結果不一致時以舊映像 tar rollout 回復。
- [ ] T025 從核心 repo 移除 `customers/shinmone/`、`apps/customer-connector-runtime/integrations/`、新模 connector 測試、`deploy/demo/`、T003 暫留的新模 Dockerfile；新增 `test/architecture/no-customer-residue.spec.ts` 與 `customer-denylist.json`（design D12）；既有守門測試改寫為通用版。
- [ ] T026 文件：`AGENTS.md`（移除 `customers/` 放置規則與例外清單）、`docs/customer-onboarding/`（改為客戶 repo 結構）、`docs/architecture/final-monorepo-architecture-acceptance.md` 的新模段落標記為歷史紀錄。
- [ ] T027 **Gate 5**（使用者於 Mac）：核心全套測試與守門測試；新模 repo 的 validate、測試、映像建置；逐項確認 SC-001～SC-005。`FEATURE017_GATE_5=`
