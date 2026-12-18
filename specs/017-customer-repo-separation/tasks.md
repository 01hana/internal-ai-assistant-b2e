# Tasks: Feature 017 — Customer Repo Separation

**Spec**: [`spec.md`](./spec.md)　**Design**: [`design.md`](./design.md)　**Plan**: [`plan.md`](./plan.md)
**Status**: 進行中

## Phase 0 — 基線與 Connector SDK

- [x] T001 `specs/README.md` 登記 017；`.specify/feature.json` 指向 017。
- [x] T002 `apps/customer-connector-runtime/src/sdk/index.ts` 與 `sdk/testing.ts`：依 design D2 匯出公開介面；runtime 的 `package.json` 設定 `name: @ideaxpress/connector-sdk`，`exports` 只開放 `.` 與 `./testing`；新增架構測試 `sdk-boundary.spec.ts`（integration 與 examples 不得 import `src/`）。
- [x] T003 新模 integration（`integrations/shinmone/*.ts`）與其 5 支測試改為只 import `connector-sdk` 與 `connector-sdk/testing`；補齊 SDK 缺少的匯出。新增 `createIntegration(environment)`，把 `production.main.ts` 的 tool mode 與設定比對移進去。
- [x] T004 基底映像：`dist/sdk/bootstrap.js`（載入 `/app/integration/index.js`、比對 manifest 與 credential profile、fail closed）；`Dockerfile` 移除 integrations 的 COPY 與寫死的 CMD；加上 SDK 範圍檢查。bootstrap 的單元測試涵蓋：缺少 integration、缺少 `createIntegration`、設定不符、SDK 範圍不符。暫時保留一份新模映像的 Dockerfile（`FROM` 基底映像），供 Gate 0 驗證。
- [x] T005 **Gate 0**（使用者於 Mac）：runtime 全部測試、typecheck、lint；建置基底映像與新模映像，啟動新模映像並確認 `/ready` 的 `productionReady: true`；確認容器內只有一份 SDK。`FEATURE017_GATE_0=PASS`

**Phase 0 執行證據（2026-11-30，VM）**：

- T002：`src/sdk/index.ts`（credential、binding、manifest 型別與函式，`createCustomerConnectorRuntimeApplication`，integration 合約 `ConnectorIntegration`／`ConnectorIntegrationModule`／`createConnectorRuntimeFromIntegration`／`ConnectorIntegrationError`，以及 Connector 合約中 integration 會用到的型別）、`src/sdk/testing.ts`（registry、readiness、bounded JSON、response extractor、合約 parser、`validRuntimeEnvironment`；fixture 由 `test/fixtures` 移到 `src/sdk/testing/`，原位置改為重新匯出）。runtime 套件改名為 `@ideaxpress/connector-sdk`，版本 `1.0.0-alpha.0`，`exports` 只有 `.`、`./testing`、`./package.json`；tsconfig `paths` 與 jest `moduleNameMapper`（runtime 與根目錄）指向 `src/sdk`，建置後由 Node 的 package self-reference 解析到 `dist/src/sdk`。新增相依 `semver`（SDK 範圍檢查）。架構測試 `test/architecture/sdk-boundary.spec.ts`：`exports` 只開放三個入口；`integrations/`、`examples/`，以及 `test/integrations/` 中 import integration 的測試，不得 import `src/` 或合約套件。
- T003：新模 integration 與 5 支測試只 import `connector-sdk`／`connector-sdk/testing`；SDK 不需額外補匯出。`shinmone-runtime.registration.ts` 新增 `createIntegration(environment)`（只允許 `kpistats-demo`），`production.main.ts` 刪除，`shinmone-production-bootstrap.spec.ts` 改以 `createConnectorRuntimeFromIntegration` 建立。
- T004：`src/sdk/bootstrap.ts`：`loadConnectorIntegration(directory)` 依序檢查絕對路徑、`package.json`、`peerDependencies` 的 SDK 範圍（`semver.satisfies`，含 prerelease）、`createIntegration`；`createConnectorRuntimeFromIntegration` 檢查 integration 形狀，以及 `CONNECTOR_MANIFEST_FILES`、`CONNECTOR_CREDENTIAL_PROFILES_JSON` 與宣告完全一致；任一失敗以錯誤碼結束（fail closed）。integration 目錄預設 `/app/integration`，可用 `CONNECTOR_INTEGRATION_DIR` 覆寫。基底 `Dockerfile` 不再 COPY integrations，CMD 為 `dist/src/sdk/bootstrap.js`，並建立 `/app/node_modules/@ideaxpress/connector-sdk` 連結到 runtime。暫時的新模映像：`integrations/shinmone/Dockerfile`（`FROM ${CONNECTOR_BASE_IMAGE}`，只放 KPIStats manifest，`/app/integration` 唯讀）與 `connector.package.json`（jose 5.10.0、SDK peer `^1.0.0-0`）。`deploy/demo`：`compose.yaml` 改用新模 Dockerfile，`build-images.sh` 先建基底再建新模（同一 TAG），`host-config.sh` 的 manifest 路徑改為 `/app/integration/kpistats-six-metric.demo.manifest.json`（Demo 主機的 `connector.env` 要在 Phase 5 切換時一起更新）。測試 `test/sdk/connector-integration-bootstrap.spec.ts`（8 tests：版本、載入成功、相對與缺少目錄、缺少或不符的 SDK 範圍、缺少 `createIntegration`、形狀錯誤、manifest／credential profile 不符、宣告一致時建立 Runtime）。
- Gate 0 第 1 輪（Codex，2026-11-30）修正：(1) Mac 上 runtime 有自己的 `node_modules`，根目錄 typecheck 與 jest 同時載入兩份 Nest（TS2322）→ 根目錄 `tsconfig.spec.json` `paths` 與 jest `moduleNameMapper` 固定使用根目錄的 `@nestjs/*`；(2) Nest CLI 把 SDK 的 `paths` 改寫成 `../../src/sdk/index.ts` → runtime `tsconfig.json` 只含 `src/`、不設 SDK alias，新模以 `tsconfig.integrations.json`（SDK 指向 `dist/src/sdk/*.d.ts`）用 tsc 編譯，scripts 改為 `build:runtime`、`build:integrations`；SDK alias 只留在 `tsconfig.test.json`；(3) 新模 Dockerfile `--omit=peer` 仍向 registry 查 SDK → 改 `--legacy-peer-deps`；基底 Dockerfile 改用 `build:runtime`。
- VM 驗證：runtime typecheck、根目錄 `tsconfig.spec.json` typecheck、eslint 通過；runtime 全部 44 suites／468 tests 通過（原 458，加 10）；根目錄 `shinmone-kpistats-staged-config`、`shinmone-reference-boundary.guard`、`connectors-module` 通過，`shinmone-reference-vertical` 需要 PostgreSQL，由 Gate 0 在 Mac 執行。以編譯後的 dist 模擬容器配置（SDK 經連結、新模放在獨立的 integration 目錄、manifest 唯讀）啟動：`productionReady: true`，integration 解析到的 SDK 與 runtime 為同一份。

- T005 Gate 0：runtime lock 檔更新（`semver`）；runtime typecheck、44 suites／468 tests；根目錄 typecheck、lint；`customers/shinmone` 158 tests（含 PostgreSQL 的 `shinmone-reference-vertical`）；全套 253 suites／2289 tests 通過（311 skipped）。基底映像單獨啟動回報 `integration_package_missing`；新模映像建置成功，`/app/integration` 唯讀、只安裝 jose、SDK 只有一份；以測試 fixture 啟動 `/ready` 為 `productionReady: true`、health `healthy`；manifest 設定不符時回報 `manifest_configuration_mismatch`。第 1 輪的 Nest 重複載入、Nest CLI 改寫 SDK 路徑、`--omit=peer` 查 registry，與第 2 輪 Dockerfile 漏 COPY `tsconfig.integrations.json` 已修正（見上方 Phase 0 證據）；第 2 輪全套一次 `Parse Error: Expected HTTP/`（`shinmone-kpistats-demo-http`）於第 3 輪單獨 2 次、全套 1 次皆通過，判定為平行執行的偶發。第 3 輪 Mac 主機 3100 被占用，第 4 輪改用 13100。`FEATURE017_GATE_0=PASS`。

## Phase 1 — Tool 定義、provisioning 與 deploy-kit

- [x] T006 JSON Schema（`packages/assistant-cli/schemas/`）：Tool 定義（只能唯讀）、provisioning bundle（customer、integration、hostApp、Tool 與 Customer 政策）、deploy profile（客戶專屬的部署值）；新模的 `tools/`、`provision/demo.json`、`deploy/demo/deploy-profile.json`。
- [x] T007 `packages/deploy-kit/provision/provision.mjs`（由 `deploy/demo/provision/provision.cjs` 改寫為 ES Module 的通用版）與 `provision-plan.mjs`（純函式）：讀取 bundle 與 Tool 定義檔；同版本內容相同略過、任一欄位不同即拒絕；拒絕非唯讀 Tool；bundle 必須與主機 identity-plan 的 customer 相同；保留 `check`／`prepare`／`activate-key` 與「先檢查衝突再寫入」。
- [x] T008 `packages/deploy-kit`：以 `git mv` 搬入通用的部署腳本、compose 與 env 範本；客戶專屬的值改由 deploy profile 提供（`host-init.sh`、`host-config.sh`、`db-tunnel.sh`、`compose.yaml`）；`deploy.sh preflight` 檢查 compose project 與既有部署一致、主機 env 與 Pack 與 profile 一致；通用版 `prepare-delivery.mjs`。映像匯出（`export-images`）移到 T020，在那之前沿用 `deploy/demo/build-images.sh`。
- [x] T010 **Gate 1**：`npm install`（`ajv` 改為直接相依）；deploy-kit 測試；新模設定資料測試；typecheck、lint；以新模產生交付目錄；`provision.mjs check` 連到本機測試資料庫（只讀）；bundle 不正確時在讀資料庫前停止。`FEATURE017_GATE_1=PASS`

**Phase 1 執行證據（2026-11-30，VM）**：

- T006：`packages/assistant-cli/schemas/` 三份 JSON Schema（draft-07）：`tool-definition.v1`（`operation` 只能是 `read`，`hasSideEffect`／`requiresConfirmation`／`requiresApproval` 必須是 `false`，input／output schema 必須是封閉物件）、`provision-bundle.v1`（customer／integration／hostApp，每個 Tool 的定義檔路徑與 Customer 政策）、`deploy-profile.v1`（compose project、context、Connector 設定、IDX MenuDetail 路徑、Active Pack 與體驗設定來源）。新模資料：`customers/shinmone/tools/<name>/1.0.0.json`（三個 KPIStats Tool，由 staged fixture 去掉 `isActive`）、`provision/demo.json`、`deploy/demo/deploy-profile.json`（值取自原本的 `host-config.sh`）。根目錄 `ajv` 改為直接的 devDependency。
- T007：`packages/deploy-kit/provision/provision.mjs`（由 `deploy/demo/provision/provision.cjs` 改寫為 ES Module，以 `createRequire` 載入 Gateway 產物；Tool、Customer 政策與 context 改由 bundle 提供，報告的數量不再寫死）與 `provision-plan.mjs`（純函式：`loadBundle`、`contextConflicts`、`toolConflicts`、`toolWrites`）。行為差異只有一項：Customer 政策改為與 bundle 比對（原本假設政策一定是 enabled 且沒有角色與權限範圍；新模 bundle 正是這個內容，所以 Demo 主機的結果不變）。以新模交付目錄的 bundle 對 Demo 主機上一次交付的 `tool-catalog.json`（模擬已寫入資料庫的狀態）比對：0 個衝突、0 筆需要寫入。測試 `packages/deploy-kit/test/provision-plan.test.mjs`（7 tests，合成資料：載入、非唯讀拒絕、重複／缺欄位／policy 格式／schemaVersion、與 identity-plan 比對、idempotent、同版本內容不同拒絕、停用的 Tool／bundle 沒有的版本／Customer 政策不同），以 `node --test` 執行（root script `test:deploy-kit`）。原 D11 中 `kpistats-local-provisioning` 的去處已更新：原子切換與 NULL session 守門只屬於本機模式切換腳本。
- T008：`deploy/demo/` 的通用檔案以 `git mv` 移到 `packages/deploy-kit/`；`compose.images.yaml`、`prepare-delivery.sh` 刪除；`deploy/demo/` 只剩 `build-images.sh` 與新的說明。`compose.yaml` 移除 6 個 build 區塊，project 名稱與 Connector 映像改用 `DEMO_COMPOSE_PROJECT`、`DEMO_CONNECTOR_IMAGE`，`SHINMONE_RUNTIME_TOOL_MODE` 移到 profile 的 `connector.environment`。`host-config.sh` 改讀 `customer/deploy-profile.json`：以新模 profile 對改寫前後在同一個模擬主機目錄產生的 env 比對，bridge／core／gateway 與 `identity-plan.json` 完全相同，`connector.env` 只多出 `SHINMONE_RUNTIME_TOOL_MODE=kpistats-demo`。`host-init.sh` 在 `compose.env` 寫入兩個新變數；`db-tunnel.sh` 的容器與網路名稱改由 `DEMO_COMPOSE_PROJECT` 組出。`deploy.sh`：映像清單由 `DEMO_CONNECTOR_IMAGE` 組出、provisioning 改讀 `bundle.json`、`preflight` 新增 `check_project`（既有 Assistant 容器的 compose project 必須相同）與 `check_delivery`（模擬主機上，舊的 `connector.env` manifest 路徑、缺少 `SHINMONE_RUNTIME_TOOL_MODE`、被改過的 Pack 三項都被擋下；新產生的 env 全部通過）。`prepare-delivery.mjs`：組出 kit、profile、bundle（Tool 路徑改到交付目錄內）、體驗設定、Pack、可選的映像 tar（檢查 sha256）與 `DELIVERY.json`；測試 `packages/deploy-kit/test/prepare-delivery.test.mjs`（4 tests，合成客戶：內容與 checksum、operation 與 bundle 不符、customer 不符、輸出目錄非空），並確認在含空白的路徑下可執行。新模資料測試 `customers/shinmone/test/contract/shinmone-delivery-config.contract.spec.ts`（5 tests：三份 schema、Tool 檔案位置與 bundle、profile 與 bundle 一致、Pack 與體驗設定存在、staged fixture 與 Tool 定義一致）。文件：deploy-kit README 新增「交付目錄與客戶設定」並移除新模描述；`AGENTS.md` §1-1、§6，`customers/shinmone/README.md`，架構文件與 Dockerfile 註解的路徑。deploy-kit 與 schema 目錄中沒有新模字樣。
- T009 移到 Phase 3A：約 20 支核心測試依賴 `seed.ts` 的新模 Tool，必須與合成客戶 fixture 一起處理。
- VM 驗證：根目錄 typecheck、eslint（deploy-kit 與新測試）通過；`node --test packages/deploy-kit/test/*.test.mjs` 11 tests 通過；新模資料測試 5 tests 通過。

- T010 Gate 1（Codex 於 Mac，2026-11-30，第 1 輪）：`npm install` 只新增根 devDependency `ajv`；deploy-kit 11 tests；typecheck、lint；`customers/shinmone` 163 tests（含新的 delivery-config 5 tests）；全套 254 suites／2294 tests 通過（311 skipped）。以新模產生交付目錄，kit 檔案沒有客戶字樣、五個腳本語法正確；compose 設定可解析（project `shinmone-assistant-demo`、connector 映像 `assistant-shinmone-runtime:<TAG>-amd64`、沒有 build context、`SHINMONE_RUNTIME_TOOL_MODE` 不在 compose）。以本機建置的 Gateway 產物對測試資料庫執行 `provision.mjs check`：exit 0、五行狀態（ToolDefinition 0/3、Customer 政策 0/3）；非唯讀 Tool 的 bundle 與錯誤 mode 皆在讀資料庫前以 exit 1 停止。`FEATURE017_GATE_1=PASS`。

## Phase 2 — `assistant-cli validate`

- [x] T011 `packages/assistant-cli`：以 `tsc` 一併編譯核心的 pack parser、query-scope 解析、體驗設定 parser 與交叉驗證、manifest 驗證（規則抽成純函式，design D5）；`assistant validate [dir]` 依 `assistant.config.json` 尋找檔案；輸出 `<檔案>:<JSON pointer> <錯誤碼> <訊息>`，有錯誤時以 1 結束，支援 `--json`。
- [x] T012 交叉檢查：bundle 引用的 Tool 檔案存在；Pack binding 指向的 Tool 名稱與版本都有定義檔；體驗設定引用的能力存在於 Active Pack 且為 active。
- [x] T013 測試：合成客戶的設定全部通過；每一類檔案各準備一份故意寫錯的版本，確認錯誤碼與位置；以新模目前的檔案執行，全部通過。
- [x] T014 **Gate 2**：CLI 測試、typecheck、lint；在核心 repo 以外的目錄安裝打包後的 CLI tarball 並執行。`FEATURE017_GATE_2=PASS`

**Phase 2 執行證據（2026-11-30，VM）**：

- T011 核心重構（行為不變）：CLI 需要的規則抽成純函式，Nest service 只包一層呼叫：`src/tools/tool-operation-validation.ts`（Tool 參數驗證；`normalizeToolJsonSchema` 由 `tool-registry.service.ts` 移出）、`src/capabilities/capability-parameter-values.ts`、`capability-binding.rules.ts`（`CapabilityToolSource` 介面）、`capability-catalog.build.ts`、`src/assistant-experience/assistant-experience.rules.ts`（`ExperienceCatalogSource` 介面）；`CapabilityCatalogScope`／`CapabilityCatalogResolution` 型別移到 `capability-pack.types.ts`（registry 再匯出）。搬移的函式內容以 diff 確認沒有改動。`admin-boundary.guard` 的 allowlist 加入新的純函式檔案、移除 admin 不再載入的 `capability-parameter-resolver.service.ts`。
- T011 CLI：`packages/assistant-cli/src/`（`config`、`schemas`、`files`、`environments`、`validate`、`diagnostics`、`main`、`index`），`tsc`（`rootDir` 為 repo 根目錄）編譯出的程式只包含 CLI、上述純函式、pack／體驗設定／query-scope parser 與 runtime 的 manifest registry，沒有 Nest service 或 Prisma client。`connector-runtime-contract` 與 `ajv` 是一般相依。新增 `schemas/assistant-config.v1.schema.json`；`customers/shinmone/assistant.config.json` 只列出會交付的兩個 Pack（`shinmone-scm-local` 指向沒有定義檔的本機 Tool，隨 D9 移除），manifest 指向目前 runtime 內的 integration。root script `test:assistant-cli`（建置後執行 `node:test`）。
- T012 交叉檢查：逐檔檢查之外，每個 `deploy/<環境>/deploy-profile.json` 視為一次交付：bundle 的 context 與 Tool、Tool 的 connectorKey、manifest 的 connectorKey／credential profile／upstream／operation、Active Pack 的存在／啟用／context／binding Tool 是否已 provision、Pack 之間不重複、體驗設定以該環境的 Active Pack 交叉驗證。
- T013 測試：合成客戶 `examples/customer-company-x/`（虛構的 ERP 倉庫低庫存品項；Tool、bundle、deploy profile、Pack、query-scope、體驗設定、manifest 各一份，Phase 3 沿用並擴充）。`packages/assistant-cli/test/validate.test.mjs` 28 tests：合成客戶與新模目前的設定都通過；每類檔案各一份故意寫錯的版本（13 項）與 8 項環境交叉錯誤，確認檔案、JSON pointer 與錯誤碼；指令的 exit code（0／1／2）、輸出格式與 `--json`；子行程確認執行期不載入 Nest、Prisma 或資料庫 client。
- VM 驗證：根目錄 typecheck（`tsconfig.spec.json`）與 CLI typecheck、eslint 通過；CLI 28 tests 通過；核心 unit 135 suites、與 capability／experience／Tool 相關的 integration 與 contract、`customers/shinmone` 與 `test/architecture` 皆通過。VM 環境無法執行的兩項：`customers/shinmone` 的 `shinmone-reference-vertical`（需要 PostgreSQL）與 `repository-safety.guard`（工作副本沒有 `.git`），留給 Gate 2 在 Mac 執行。

- T014 Gate 2：CLI 28 tests、根目錄與 CLI typecheck、核心測試、離線 tarball 安裝已在 VM 通過；Codex 於 Mac（2026-11-30，第 1 輪，macOS 26.6.2、Node v26.13.1、npm 12.2.3）執行 VM 無法驗證的項目：全 repo lint exit 0；`shinmone-reference-vertical` 與 `repository-safety.guard` 2 suites／6 tests 通過；在 repo 外連網安裝 contract 與 CLI tarball（同一指令，未向 registry 查詢 contract），合成客戶與新模的 `assistant validate` 皆 exit 0；沒有留下 `dist/` 或 tarball。`FEATURE017_GATE_2=PASS`。

## Phase 3 — 合成客戶與核心測試遷移

**3A：合成客戶與既有核心測試**

- [x] T015 合成客戶（內容全部虛構，design D8）：`examples/customer-company-x/` 為完整的客戶 repo 範例（Pack、query-scope、體驗設定、Tool 定義、bundle、deploy profile 與只依賴 `connector-sdk` 的 `connector/`）；`test/fixtures/synthetic-customers/company-y/` 為第二個客戶。`scripts/verify-example-connector.sh` 在乾淨目錄安裝 tarball、編譯、以基底映像啟動並檢查 `/ready`。
- [x] T009 `scripts/seed.ts` 移除 `SHINMONE_REFERENCE_TOOL_DEFINITION` 與 `SHINMONE_ADDITIONAL_PERIOD_TOOL_DEFINITIONS`，改為合成客戶的 Tool（與 T016 一起，讓依賴這些 Tool 的核心測試同時改用合成客戶）。
- [x] T016 讀取新模 Pack 或 fixture 的核心測試改用合成客戶（design D11 第三張表第一列）；`test/support/feature011-direct.fixture`、`us1-test-app.helper` 改為不引用新模。

**Phase 3A 第 1 批執行證據（2026-11-30，VM）**：

- T009：`scripts/seed.ts` 的 `SHINMONE_REFERENCE_TOOL_DEFINITION`／`SHINMONE_ADDITIONAL_PERIOD_TOOL_DEFINITIONS` 改為合成 Customer A 的 `WORK_ORDER_COUNT_TOOL_DEFINITION`／`WORK_ORDER_COUNT_PERIOD_TOOL_DEFINITIONS`（三個 `work-orders.*-new-count` Tool 名稱與內容不變），權限由 `menu:SCM_DASHBOARD:read` 改為合成的 `menu:ERP_DASHBOARD:read`。`us1-test-app.helper` 的對應 Tool id 改為 `tool-definition-work-orders-monthly-new-count-001`。
- T016：讀取新模檔案的核心測試改用 Customer A 合成 fixture（design D8 補充）：
  - 原本位於 `customers/shinmone/test/fixtures/` 但內容已是 Customer A 的兩份 Pack，以 `git mv` 移到 `test/fixtures/capability-packs/customer-a-work-orders.v1.json`、`customer-a-trust-negative.v1.json`（packId 一併改名）；
  - `shinmone-scm-local` Pack 的使用者（`feature011-capability-resolution` integration／eval、`feature011-feature010-cutover`、`llm-tool-selection` unit／live）改用 `customer-a-work-orders`（customer-a／integration-a／admin），兩者的能力與別名相同；
  - `llm-tool-selection` 的 KPIStats Demo 案例改為新的 `customer-a-dashboard-periods.v1.json` 與測試內的合成指標；`connectors-module` 改用測試內的合成 adapter binding；`feature011-test-migration-fixtures` 的「其他客戶範圍」改為 `company-y`；
  - `feature011-direct.fixture` 的 work-orders Tool 改屬 Customer A，移除不再需要的 `additionalMonthlyToolPolicyCustomerIds`；
  - 只以新模字串當測試值的核心測試（`local-permission-scope-propagation`、`tool-permission-precheck`、`customer-tool-policy`、`feature010-followup-routing`、`feature009-customer-b-portability`）改用合成 ID 與 `menu:ERP_*`；
  - 仍使用核心 work-orders Tool 的兩支新模測試（`shinmone-reference-vertical`、`shinmone-assistant-trust-negative`）同步改用 `ERP_*` 選單與新的 fixture 路徑，3B 改寫。
  - 核心 `test/` 中剩下的新模字樣只有外洩檢查的 regex 與兩支守門測試（`shinmone-reference-boundary.guard`、`query-understanding-generic-routing.guard`），由 T025 的 denylist 守門一起改寫。
- VM 驗證：typecheck、eslint 通過；核心 unit、eval、contract、architecture、integration 與 `customers/shinmone` 全部通過，VM 無法執行的只有需要 PostgreSQL 的 `customer-reset-seed`、`customer-migration-enforcement`、`gateway-key-rotation.remote-jwks`、`shinmone-reference-vertical`，以及需要 `.git` 的 `repository-safety.guard`，留給 Gate 3。

**Phase 3A 第 2 批執行證據（2026-11-30，VM）**：

- T015 company-x：CLI 用的設定檔由 `test/fixtures/synthetic-customers/company-x/` 以 `git mv` 移到 `examples/customer-company-x/`，加上 `connector/`（`src/`：bootstrap／credential provider、`X-Api-Key` 套用方式、`createIntegration()`；`manifests/`；`test/integration.test.mjs`；`Dockerfile`；`.dockerignore`）與 README，成為完整的客戶 repo 範例，manifest 只有一份。hostApp 改為與 company-y 共用的 `erp-portal`。
- T015 company-y：`test/fixtures/synthetic-customers/company-y/`（虛構的待出貨訂單數；Tool、bundle、Pack、query-scope、體驗設定），`assistant validate` 通過，CLI 測試新增一項（29 tests）。
- T015 驗證腳本：`scripts/pack-packages.mjs`（暫存複製套件、`file:` 相依改為 `^<版本>`、打包；Phase 4 `release.mjs` 沿用）；SDK 與 contract 的 `package.json` 加上 `files`（SDK 只含 `dist/src/`，不含 integration；contract 只含 `dist/`）。`scripts/example-connector-env.mjs` 依 deploy profile 產生 Connector env。`scripts/verify-example-connector.sh`：打包 → 乾淨目錄安裝與建置、`npm test` → 建置基底與範例映像 → `/ready` 為 `productionReady: true` → manifest 不符時以 `manifest_configuration_mismatch` 拒絕。
- VM 驗證（無 Docker、無網路）：範例以 repo 內的 SDK 編譯、4 tests 通過；以模擬映像的目錄（integration 檔案唯讀、SDK 連結）與產生的 env 在 process 內啟動 Runtime，readiness 全部就緒、`/health` 為 healthy；兩個 tarball 的內容與改寫後的相依正確、SDK tarball 沒有新模檔案；runtime `sdk-boundary`（掃描 `examples/`）與 SDK bootstrap 測試通過；eslint 通過。Docker 與 npm registry 的完整流程留給 Gate 3。

**3B：新模測試改寫為核心合成客戶測試**

- [x] T017 依 design D11 第一張表，改寫：`kpistats-demo-http`、`kpistats-postgres-http`、`connector-deployment`、`permission-company-gap`、`trust-negative` 的引擎行為、`assistant-experience` 的 Core 行為、`kpistats-demo` 的 Result Policy；`reference-vertical` 改以 `examples/customer-company-x` 進行。在 `design.md` 附錄記錄每個原本的 `it` 對應到的新測試，或標記為 018 eval。

**Phase 3B 執行證據（2026-12-01，VM；逐項對照見 design 附錄 A）**：

- 批次 A：`shinmone-connector-deployment` → 核心 `connector-deployment.registry` 補兩項（單一欄位不同時不解析、wildcard instance）；`shinmone-permission-company-gap` → `test/integration/idx-permission-company-boundary`（company-x 範例的 Tool 與選單）；`shinmone-assistant-experience` → `test/integration/assistant-experience-active-pack`（company-x 範例的 Pack、體驗設定與 Tool，經真實的 catalog 與 availability service）；`shinmone-kpistats-demo.contract` → `test/contract/synthetic-period-dashboard.contract`，新增共用的虛構期間儀表板 fixture `test/support/synthetic-period-dashboard.fixture`（`llm-tool-selection` 改用它）。四支新模測試已刪除。
- 批次 B：`shinmone-kpistats-demo-http`、`shinmone-kpistats-postgres-http` → `test/contract/synthetic-period-dashboard-http`、`synthetic-period-dashboard-postgres-http`，流程與斷言不變，資料改用虛構的期間儀表板 fixture（主題改為訂單統計，問句可由核心詞庫辨識）與 Customer A 的 Pack；`customer-b-context-isolation` 的同名 capability 改為 `dashboard.period-metrics`。兩支新模測試已刪除。
- 批次 C：`shinmone-assistant-trust-negative` 以 `git mv` 搬到 `test/integration/query-scope-trust-negative`，公司範圍詞彙改用核心的合成詞彙，30 個案例全部通過。新測試的註解改為指向 design 附錄 A，不寫客戶名稱（配合 T025 的 denylist）。
- 批次 D：`shinmone-reference-vertical` 以 `git mv` 搬到 `test/integration/example-customer-vertical`，改用 company-x 範例的 integration、manifest、Pack 與 provisioning bundle（`test/support/example-customer.fixture`），移除只屬於新模前端的本機瀏覽器演練。範例補正 Tool `outputSchema`（與 manifest 抽取一致、加上 Result Policy）與 Pack aliases；新增 VM 可執行的 `test/integration/example-customer-resolution`。刪除不再使用的 `shinmone-reference.fixture` 與 `shinmone-kpistats-demo.v1` Pack。T017 完成；`customers/shinmone/test/` 剩下的測試依 D11 於 Phase 5 搬到新模 repo（`assistant-experience` contract、`delivery-config`、`kpistats-local-provisioning`、`kpistats-staged-config`、`c01-query-scope` unit）。

**3C：字串與本機工具**

- [x] T018 Gateway、Identity Bridge、`connector-runtime-contract`、runtime `diagnostics` 測試中的新模 ID 改為合成客戶 ID；`dev/local-assistant` 移除 `local-shinmone-mode.mjs`，預設使用 `company-x`；`dev/connector-local` 同上。

T018 執行紀錄：
- 批次 3C-1（測試字串）：Gateway leak regex 移除客戶名、選單改 `ERP_ORDERS`；Bridge connector-binding 測試改 `company-x-erp-bootstrap-v1`／`company-x-erp-api-key-v1`；contract binding 測試改 `IdxNativeToken`；runtime diagnostics 改用內嵌的合成 manifest。
- 批次 3C-2a（本機工具）：新增 `local-customer.mjs`、`local-provision-customer.mjs`、`dev/connector-local/build-integration.mjs`；改寫 `generate-local-authority.mjs`、`start-runtime.mjs`、Caddyfile、compose；刪除 `local-shinmone-mode.mjs`、`local-config-merge.mjs` 與 `kpistats:local:provision`。VM：本機工具測試 34/34；以產生的 `runtime.env` 啟動 Connector Runtime，`/ready` 為 `productionReady: true`。
- 批次 3C-2b：Bridge 本機 kid 改 `bridge-local-2026-01`；`local-feature007-provision.cjs` 與 `local-verify-session.cjs` 由產生的 `bridge.env` 取得 Customer、Integration、HostApp；`idx-proxy.conf` 改為 nginx 樣板 `idx-proxy.conf.template`，上游由 `LOCAL_IDX_UPSTREAM_ORIGIN` 提供；`local-verify-idx.cjs` 的直連探測同樣改讀此設定；`env/local.env.example` 改用 company-x。VM：Bridge `test/deployment` 65/65、Gateway feature007 provisioning 10/10（DB 測試 1 項留給 Gate 3）。
- [x] T019 **Gate 3**（使用者於 Mac）：全套測試（含 DB 測試）、typecheck、lint；`scripts/verify-example-connector.sh` 通過；確認 D11 對照的每一項都已落地或標記為 018。`FEATURE017_GATE_3=PASS`

T019 Gate 3：
- 第 1 輪修正：example vertical 的 TLS 主機名稱改用憑證 fixture、`pack-packages.mjs` 支援 npm 12 的 `npm pack --json`、測試 helper 由 repo 根目錄解析 Pack 路徑、Feature 011 inventory 改指 Customer A pack、Bridge 測試 typecheck 固定單一 `@nestjs`、JWKS 掃描略過公鑰 modulus、trust-chain e2e 補 Feature 013 的 `opening`。
- 第 2 輪修正：範例 Connector 映像改為 `chmod -R a=rX /app/integration`（Mac 上原始檔為 0600 時的 EACCES）；第 2 輪其餘失敗為第 1 輪 `local:stop` 停掉測試 DB 所致。
- 第 3 輪（Node 22）：Core 260 suites／2,303 tests、e2e 7／29、Gateway 83／1,589 全數通過（skip 只有選用開關）；隔離 PostgreSQL contract 2/2；`verify:example-connector` PASS（`productionReady: true`、不相符 manifest 遭拒）。前輪已通過：Bridge 43／390、Runtime 44／468、contract 10／85、deploy-kit 11、CLI 29、local-assistant 34、lint、typecheck、IDX proxy 樣板。
- 使用者手動 `npm run local:start`：全部 PASS，`LOCAL_ASSISTANT_READY=YES`。
- D11 每一列均已落地，或標記為 018／Phase 5。


## Phase 4 — 發布 1.0.0

- [x] T020 `scripts/release.mjs prepare|publish <version>`（design D7）：檢查工作區與版本、更新各套件版本、建置、以 buildx 建置 amd64 映像、推送映像與 npm 套件、寫入 CHANGELOG、建立 tag；任一步驟失敗即作廢該版本號。各套件 `publishConfig` 指向 npm.pkg.github.com；registry 位置集中在一個設定。deploy-kit 新增 `export-images <version>`（tar＋sha256），取代並移除 `deploy/demo/build-images.sh`。

T020 執行紀錄：
- npm scope 由 `@internal-ai-assistant` 改為公司組織的 `@ideaxpress`（GitHub Packages 要求 scope 等於擁有者）；前端 `assistant-sdk` 屬另一個 repo，名稱未改。
- `packages/deploy-kit/registry.json` 集中 npm 與映像位置；五個產品套件移除 `private`、加上 `publishConfig`（`internal-identity-contract` 補 `files`）；服務（Core、Gateway、Bridge）維持 private。
- `scripts/release.mjs`（`prepare`／`publish`／`--dry-run`）與純函式 `scripts/release-lib.mjs`；`deploy-kit/export-images.mjs`（bin `assistant-export-images`）；移除 `deploy/demo/build-images.sh`，`deploy/demo/README.md` 改寫為過渡期的新模交付步驟。
- CHANGELOG 由 `prepare` 自動產生草稿（上一個 `v*` tag 之後的 Conventional Commit 標題），檢查並刪除草稿標記後才能 `publish`。
- VM：`npm run test:release` 9/9、deploy-kit 13/13；以 VM 副本模擬 tag 與三個 commit，草稿正確略過 `docs`、將 `fix!`／`BREAKING CHANGE` 列為破壞相容；在 VM 副本執行 `prepare 9.9.9-dryrun.1` 與 `publish --dry-run --skip-images`，打出 5 個 tarball（`file:` 相依改為 `^版本`、SDK 不含任何客戶 integration、contract 只含 `dist`）。映像建置、推送與發布在 Gate 4 執行。

- [x] T021 `docs/release/compatibility.md`（版本規則、各合約的升版規則、客戶 repo 如何鎖定與升級）與 `docs/release/CHANGELOG.md`。
- T021：`compatibility.md` 列出共用版本號的產物、MAJOR／MINOR／PATCH 的判斷、六類對外合約各自的升版規則、同一部署必須同版本的內部介面，以及客戶設定資料夾中五個需鎖定同一版本的位置與升級步驟；`CHANGELOG.md` 只有標頭，段落由 `release.mjs prepare` 產生。
- [x] T022 **Gate 4**（使用者於 Mac）：執行 `release.mjs prepare 1.0.0`、commit 後 `release.mjs publish 1.0.0`；在另一個沒有核心原始碼的目錄，只用 GitHub 帳號 `npm install` 全部套件、`docker pull` 全部映像，並以 `examples/customer-company-x` 的複本完成建置。`FEATURE017_GATE_4=PASS`（1.0.0-rc.1）

T022 Gate 4（使用者於 Mac，2026-12-02，說明見 `gates/gate-4.md`）：
- 先發 pre-release `1.0.0-rc.1`，在 Phase 5 以它部署新模 Demo 並完成回歸比對後，再發正式版 `1.0.0`。
- 第 0 步：以 `lyh1013` 推送無關的測試映像到 `ghcr.io/ideaxpress` 成功（確認 Member 可建立套件），之後刪除。
- `release.mjs prepare 1.0.0-rc.1` → commit `chore(release): 1.0.0-rc.1` → `publish --dry-run`（四個 linux/amd64 映像、五個 tarball）→ `publish`：四個映像推送到 `ghcr.io/ideaxpress`，五個套件以 dist-tag `next` 發布到 `npm.pkg.github.com`，tag `v1.0.0-rc.1` 已推送。
- 在沒有核心原始碼的目錄：從 registry 安裝五個套件，`assistant validate` 通過範例（七類設定檔各 1）；範例 Connector 以已發布的 SDK 安裝、建置、測試 4/4，以 `ghcr.io/ideaxpress/assistant-connector-runtime:1.0.0-rc.1` 為基底建置映像並啟動，`/ready` 為 `productionReady: true`；`assistant-export-images` 拉取產品映像並匯出 `assistant-backend-1.0.0-rc.1.tar` 與 `.sha256`。

## Phase 5 — 新模設定搬遷與 Demo 切換

- [x] T023 在 `idx-shinmone-scm-backend` 建立 `assistant/`（design D1；該 repo 的變更由使用者自行 commit，Claude 不 stage、不寫 commit message）。搬入 `customers/shinmone/` 的設定與新模 Connector；connector 與其測試只依賴 `1.0.0-rc.1` 的 SDK；把 D11 中「新模 repo」的項目寫成資料測試與 connector 測試；npm scripts 執行 validate、test、映像建置；README 註明過渡期的驗證方式。

T023 執行紀錄（2026-12-02，新模後端 repo 分支 `feature/assistant-config`，由使用者 commit）：
- 搬入：Tool 定義 3、provision、deploy profile、Active Pack `shinmone-scm-kpistats`、體驗設定、Demo 的 query-scope、docs。本機專用的 Pack、`company-scope.local`、本機 provisioning 腳本與 `work-orders.*` manifest 不搬（本機模式已於 3C 移除）。
- 新模後端只改兩處：`tsconfig.json`、`tsconfig.build.json` 排除 `assistant`（其 `include` 含 `**/*.json`）；`nest build` 後 `dist/` 不含 `assistant`。`assistant/.gitignore` 補上子資料夾的 `node_modules`、`dist`。
- Connector：provider 與 bearer 套用方式原樣搬入；integration 只保留 KPIStats manifest（檔名不變），仍要求 `SHINMONE_RUNTIME_TOOL_MODE=kpistats-demo`；Dockerfile 以 `npm ci --omit=dev --legacy-peer-deps` 只安裝 `jose`，基底映像由 `npm run connector:image` 依 `assistant.config.json` 的版本傳入。
- 測試：Connector 13 個（KPIStats manifest 請求與回應契約、credential provider、Runtime 組合與設定不一致時拒絕），設定資料 3 個（三個期間各一個唯讀 binding、延伸建議不重複剛回答的期間、公司範圍規則恰好套用三個 binding）；原 `customers/shinmone/test` 中格式與交叉引用的檢查由 `assistant validate` 涵蓋。需要 Core 引擎的問句判斷記在新模的 `docs/demo-regression.md`（T024 回歸題組與 018 eval 的依據）。
- 驗證（使用者於 Mac，已發布的 `1.0.0-rc.1`）：`npm test` 通過（validate、資料測試 3/3、Connector 13/13）；`npm run connector:image` 建出 `assistant-shinmone-runtime:1.0.0-rc.1-amd64`。
- [x] T024 Demo 主機切換（使用者執行）：
  1. 記錄搬遷前的回歸題組結果：KPIStats today／thisWeek／thisMonth、追問、跨公司拒絕、權限不足、比較兩期間拒絕；
  2. 以新模 repo 與 deploy-kit 產生交付目錄與映像 tar（`export-images 1.0.0-rc.1`）；compose override 保留原本的 project 名稱與 volume（沿用現有資料庫與資料）；
  3. provisioning `check` 必須回報無變更；
  4. `deploy.sh upgrade` 切換到 `1.0.0-rc.1`，重跑題組，比對回答、拒答原因與 audit 事件類型；
  5. 結果不一致時以舊映像 tar rollout 回復。

T024 執行紀錄（使用者於 Demo 主機，2026-12-02，步驟見 `gates/t024-demo-cutover.md`）：
- 切換前版本 `main-20261127-f958b1bb1d6a`，切換後 `1.0.0-rc.1`；主機部署目錄與檔案先打包備份，`compose.env`、`connector.env` 另存 `.bak-pre-017`。
- 升級既有部署需補的設定：`compose.env` 加 `DEMO_COMPOSE_PROJECT=shinmone-assistant-demo`、`DEMO_CONNECTOR_IMAGE=assistant-shinmone-runtime`（舊版 `compose.yaml` 寫死、新版由 `compose.env` 提供）；`connector.env` 的 `CONNECTOR_MANIFEST_FILES` 改為 `/app/integration/…`，補 `SHINMONE_RUNTIME_TOOL_MODE=kpistats-demo`。之後 `preflight` 通過。
- `deploy.sh provision`（以舊 Gateway 映像執行新版 provision 腳本）：Customer、IntegrationBinding、TrustProfile、簽章金鑰、3 個 Tool 與 Customer 政策全部「已存在且相同，略過」，沒有寫入。
- `deploy.sh upgrade` 完成，各服務 healthy 且為 `1.0.0-rc.1`；Connector 日誌無錯誤。
- 回歸：切換後 `ToolCall` 中 today／weekly／monthly 皆 success；題組結果與切換前一致。「問其他公司」（題組第 6 題與「今天台積電有沒有新增訂單」）切換前後都回答登入公司自己的數字：Demo 未啟用公司範圍規則，屬既有行為（11/11 提問測試指南已記錄），資料由使用者自己的 token 取得，沒有跨公司資料。
- 後續（不屬於 017 的行為不變範圍）：(1) 新模業務確認 query-scope 中 `AI_INFERRED` 的指標詞後，在 Demo 啟用 `company-scope.demo.v1.json`；(2) Core 公司範圍引擎處理直接出現的公司名稱（如「台積電」），以 Feature 018 eval 驗證。

- [x] T025 從核心 repo 移除 `customers/shinmone/`、`apps/customer-connector-runtime/integrations/`、新模 connector 測試、`deploy/demo/`、T003 暫留的新模 Dockerfile；既有測試拿掉寫死的新模字樣，只剩新模檢查的守門測試整支刪除；全 repo 檢查一次客戶專屬內容（design D12，不新增守門測試與 denylist）。
  - 執行證據（2026-12-02，VM）：以 `git rm` 移除 52 個檔案；jest、tsconfig、runtime build 不再引用 `customers/` 與 `integrations/`；`docker-compose.yml`／`.env.example` 的預設 Pack 改為 company-x 範例；Gateway 測試的選單 ID 改為合成的 `ERP_*`；manifest 測試的端點改為 `/reports/monthly-count`。全 repo 檢查（排除 `specs/`）後，客戶字樣只剩 T026 要處理的文件。typecheck（6 個 tsconfig）、eslint 通過；runtime 416、connector-runtime-contract 85、Gateway managed-identity-exchange 921、受影響的核心 contract／integration／unit 測試全部通過。
- [x] T026 文件：`AGENTS.md`（移除 `customers/` 放置規則與例外清單）、`docs/customer-onboarding/`（改為客戶 repo 結構）、`docs/architecture/final-monorepo-architecture-acceptance.md` 的新模段落標記為歷史紀錄。
  - 執行證據（2026-12-03）：`AGENTS.md` 改為客戶資料夾／客戶 repo 的規則（結構、不進 repo 的內容、本 repo 禁止事項、接入流程），刪除 `customers/` 放置規則、1-1 節過渡位置與已知例外清單；`docs/customer-onboarding/` 三份文件移除新模驗收紀錄連結與客戶詞彙，`customer-artifact-map.md` 新增客戶資料夾的檔案位置對照；`docs/architecture/final-monorepo-architecture-acceptance.md` 加上歷史紀錄說明；Feature 013 兩份文件與 CHANGELOG 的路徑、客戶名稱同步修正。全 repo 檢查（排除 `specs/`）後，客戶字樣只剩這份歷史紀錄。
- [x] T027 **Gate 5**（使用者於 Mac，不需 VPN）：核心全套測試、typecheck、lint、build；`verify:example-connector`；`local:start` 以新模客戶資料夾啟動；逐項確認 SC-001～SC-005（SC-002、SC-003、SC-005 沿用 Gate 4、T024、Gate 3 的結果，新模 `assistant/` 自 T023 後未變更，不重跑）。`FEATURE017_GATE_5=PASS`
  - 執行證據（2026-12-04～12-07，Mac）：typecheck、lint、build 通過；Core 248 suites／2218 tests、e2e 29、Gateway 1470、Connector Runtime 416、Identity Bridge 390、connector-runtime-contract 85，以及 local-assistant、deploy-kit、assistant-cli、release 測試全部通過；`verify:example-connector` PASS；`local:start` 以新模 `assistant/`（demo 環境）啟動，`local:doctor` 全部 PASS，新模前端本機登入與對話正常；全 repo 檢查只剩已標記的歷史紀錄。
  - Gate 5 修正：lint 忽略本機產生的目錄；`feature011-legacy-semantic-inventory` 不再掃描 `customers/`；`internal-identity-contract-package` 改檢查 `publishConfig`；e2e 逾時改為 60 秒；本機工具修正 f510825 留下的三個問題（通道重建時更新信任設定的腳本引用已移除的 `AUTHORITY`、IDX proxy 的 nginx 設定無法產生、切換本機客戶後舊客戶的信任設定仍啟用），並在 cloudflared 通道健康檢查前先確認 DNS 已發布，避免 macOS 快取「查不到」。
  - 本機改用新模 demo 環境的 ID（`customer-shinmone`）；017 之前的本機資料留在 `customer-shinmone-scm-local` 底下，不搬移（2026-12-07 決定）。
- T028 **移出 017**（2026-12-07 決定）：正式版 `1.0.0` 延後到 Feature 018 與核心對話能力加強完成後發布，讓 CLI、deploy profile 與 Pack 格式定案後才宣告穩定。屆時執行：`release.mjs prepare`／`publish 1.0.0`；新模 repo 改鎖 `1.0.0`，Demo 以 `deploy.sh upgrade` 升級並重跑回歸題組；更新部署手冊（專案文件 `runbooks/deploy-192.168.10.110.md` 第 8.1 節，含 `compose.env` 新增的 `DEMO_COMPOSE_PROJECT`、`DEMO_CONNECTOR_IMAGE`）。之間需要時以 `1.0.0-rc.N` 發布。
