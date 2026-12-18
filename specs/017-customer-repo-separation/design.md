# Design: Feature 017 — Customer Repo Separation

**Spec**: [`spec.md`](./spec.md)　**Plan**: [`plan.md`](./plan.md)

## 0. Reuse Inventory

| 需要 | 沿用 |
| --- | --- |
| Connector 的啟動與註冊 | `createCustomerConnectorRuntimeApplication`（`apps/customer-connector-runtime/src/main.ts`）；新模 `createShinmoneRuntimeIntegration` 的回傳形狀就是 integration 進入點的合約 |
| Connector 合約型別 | `@ideaxpress/connector-runtime-contract`（manifest 型別與驗證、wire、limits、errors、service-auth） |
| 身份合約 | `@ideaxpress/internal-identity-contract` |
| Capability Pack 驗證 | `capability-pack.parser.ts` |
| 公司範圍規則驗證 | `query-scope-config.ts`、`company-scope.policy.ts` |
| 體驗設定驗證 | `assistant-experience.parser.ts`、`assistant-experience.validator.ts`（013 的交叉驗證） |
| Connector manifest 驗證 | `operation-manifest.registry.ts`、`closed-json-schema.validator.ts`、`request-profile.registry.ts` |
| 正式環境 provisioning | `deploy/demo/provision/provision.cjs`（Customer、IntegrationBinding、TrustProfile、Gateway 簽章金鑰、ToolDefinition、CustomerToolPolicy；先檢查衝突再寫入） |
| 體驗設定 provisioning | `provision-assistant-experience.cli`（Core 映像內） |
| 部署流程 | `deploy/demo/` 的 `deploy.sh`（含 rollout）、`host-init.sh`、`host-inspect.sh`、compose、env 範本 |
| IDX 身份與權限投影 | `src/idx/`、Identity Bridge 的 IDX transport。屬於宿主平台（IdeaXpress）層級，不是新模專屬，留在核心 |
| 合成客戶的基礎 | `feature009-customer-b-portability`、mock adapters、`test/fixtures/idx-semantic.vectors` |

## D1. 產物與 repo 結構

**核心 repo 發布的產物（同一個產品版本號）**

| 產物 | 種類 | 來源 |
| --- | --- | --- |
| `assistant-core` | 映像 | 根目錄 `Dockerfile` |
| `assistant-gateway` | 映像 | `apps/gateway` |
| `assistant-identity-bridge` | 映像 | `apps/identity-bridge` |
| `assistant-connector-runtime` | 映像（基底） | `apps/customer-connector-runtime`，不含任何 integration |
| `@ideaxpress/connector-sdk` | npm | Connector Runtime 的公開入口（D2） |
| `@ideaxpress/connector-runtime-contract` | npm | 既有套件 |
| `@ideaxpress/internal-identity-contract` | npm | 既有套件 |
| `@ideaxpress/assistant-cli` | npm | `packages/assistant-cli`（D5） |
| `@ideaxpress/deploy-kit` | npm | `packages/deploy-kit`（D6） |
| JSON Schema | 隨 `assistant-cli` 發布 | Pack、query-scope、assistant-experience、Tool 定義、provisioning bundle、Connector manifest |

**新模的客戶設定：`idx-shinmone-scm-backend/assistant/`**（下稱「新模 repo」）

客戶設定是一個自成一體的資料夾：公司自行維護的系統放在該系統既有 repo 的 `assistant/` 子資料夾，外部客戶放在獨立的客戶 repo 根目錄，結構相同。下列路徑相對於該資料夾。

```
assistant.config.json            鎖定的產品版本、各類設定檔的位置（D5）；各環境的 customerId／integrationId／hostApp 寫在 deploy profile
tools/<name>/<version>.json      Tool 定義（D4）
capability-packs/  query-scope/  assistant-experience/   原 customers/shinmone/ 的同名目錄
provision/<environment>.json     provisioning bundle（D4）
connector/
  src/                           原 integrations/shinmone/*.ts，改 import connector-sdk
  manifests/                     原 *.manifest.json
  test/                          原 apps/customer-connector-runtime/test/integrations/shinmone-*.spec.ts
  Dockerfile                     FROM assistant-connector-runtime:<版本>
deploy/demo/                     compose override、env（不含秘密）、host-config 的新模值
docs/                            原 customers/shinmone/docs/
test/                            只依賴已發布產物的資料測試（D11）
.npmrc                           指向 npm.pkg.github.com（只放 registry，不放 token）
```

## D2. Connector SDK 與 integration 進入點

- 在 `apps/customer-connector-runtime/src/sdk/index.ts` 建立唯一的公開入口，只匯出新模 integration 與其測試實際用到的介面：
  - credentials：`CredentialProvider`、`CredentialProfileConfiguration`、`executionScopedCredentialMaterial`；
  - bindings：`BindingRevocationReason`、bootstrap provider 介面；
  - manifest：`MappedReadRequest`；
  - 啟動：`createCustomerConnectorRuntimeApplication`；
  - 測試輔助（`@ideaxpress/connector-sdk/testing`）：`OperationManifestRegistry`、`RequestProfileRegistry`、`CredentialProfileRegistry`、response extractor、bounded JSON、readiness、runtime 環境 fixture。
- 套件就是 Connector Runtime 本身（`apps/customer-connector-runtime` 改名為 `@ideaxpress/connector-sdk`），發布整份 `dist`，但 `exports` 只開放 `.`、`./testing` 與 `./package.json`。其他路徑一律無法 import。核心 repo 內以 tsconfig `paths` 與 jest `moduleNameMapper` 指向 `src/sdk`；建置後的 integration 由 Node 的 package self-reference 解析。
- **Integration 進入點合約**：客戶映像的 `/app/integration/index.js` 匯出

  ```ts
  createIntegration(environment): {
    bootstrapProviders, credentialProviders, credentialStrategies,
    credentialProfiles, manifestFiles   // manifestFiles 為相對 /app/integration 的路徑
  }
  ```

  `manifestFiles` 是 manifest 的絕對路徑（integration 以 `__dirname` 組出，例如 `/app/integration/x.manifest.json`）。與現在的 `createShinmoneRuntimeIntegration` 形狀相同。新模 `production.main.ts` 的 tool mode 檢查改寫進新模的 `createIntegration`；設定比對移到 SDK 的 `createConnectorRuntimeFromIntegration`，所有客戶共用。
- 基底映像的入口 `dist/src/sdk/bootstrap.js` 依序做三件事（integration 目錄預設 `/app/integration`，可用 `CONNECTOR_INTEGRATION_DIR` 覆寫，必須是絕對路徑）：載入 `/app/integration/index.js`；確認 `CONNECTOR_MANIFEST_FILES`、`CONNECTOR_CREDENTIAL_PROFILES_JSON` 與 integration 的宣告一致；呼叫 `createCustomerConnectorRuntimeApplication`。任何一步失敗都以非 0 結束並寫出原因（fail closed）。
- `connector-sdk` 在客戶 repo 是 `peerDependency`。客戶映像以 `npm ci --omit=dev --legacy-peer-deps` 安裝 integration 自己的相依套件（`--omit=peer` 仍會向 registry 解析 peer，所以不用），確保執行時只有基底映像那一份 SDK。
- integration 必須以 tsc 對已建置的 SDK 型別（`dist/src/sdk/*.d.ts`）編譯，輸出保留 `require('@ideaxpress/connector-sdk')`。Nest CLI 會把 tsconfig `paths` 改寫成原始碼的相對路徑，所以 runtime 的 Nest 建置只包含 `src/`；核心 repo 內的新模 integration 以 `tsconfig.integrations.json` 另外編譯（`build` = `build:runtime` + `build:integrations`）。
- 根目錄的測試與 typecheck 會載入 runtime 原始碼；為避免同時載入根目錄與 runtime 各自的 Nest，根目錄的 `tsconfig.spec.json` `paths` 與 jest `moduleNameMapper` 把 `@nestjs/common`、`core`、`platform-express` 固定到根目錄的 `node_modules`。
- SDK 與 runtime 合約的版本關係：SDK 的 major 版本等於產品 major。Connector 啟動時會檢查 integration 宣告的 SDK 範圍，不相符就拒絕啟動。

## D3. 基底映像與客戶映像

- 基底映像：移除 `COPY apps/customer-connector-runtime/integrations`，CMD 改為 `node dist/src/sdk/bootstrap.js`；建立 `/app/node_modules/@ideaxpress/connector-sdk` 連結到 runtime，讓 `/app/integration` 中的程式解析到同一份 SDK。`/app/integration` 不存在或沒有 `package.json` 時拒絕啟動。
- 客戶映像（新模 `connector/Dockerfile`）：

  ```dockerfile
  FROM ghcr.io/<owner>/assistant-connector-runtime:<版本>
  COPY --chown=node:node connector/package*.json /app/integration/
  RUN cd /app/integration && npm ci --omit=dev --legacy-peer-deps
  COPY --chown=node:node connector/dist/ connector/manifests/ /app/integration/
  ```

- 健康檢查沿用基底映像的 `/ready`（`productionReady: true`）。
- compose 的 connector 服務：映像名稱與 tool mode 等新模的值，改由客戶 repo 的 compose override 提供（D6）。

## D4. Tool 定義與 provisioning bundle

- **Tool 定義檔**沿用現有 `tool-catalog.json` 的單筆格式（`name`、`version`、`description`、`resource`、`operation`、`inputSchema`、`outputSchema`、discovery metadata），一個檔案一個 Tool 版本。JSON Schema 規定 `operation` 只能是唯讀（`read`）。
- **Provisioning bundle**（`provision/<environment>.json`）：customer／integration／hostApp，以及每個 Tool 版本（引用 `tools/` 的檔案）與其 CustomerToolPolicy（啟用狀態、角色、權限範圍）。TrustProfile 與 Gateway 簽章金鑰的參數來自主機的 `identity-plan.json`（`host-config.sh` 依 deploy profile 與主機的金鑰產生），bundle 的 customer／integration／hostApp 必須與它相同。
- `provision.cjs` 搬進 deploy-kit（D6），改寫為 ES Module `provision.mjs`（以 `createRequire` 載入 Gateway 的 CommonJS 產物，依 AGENTS.md §7），比對規則抽成純函式 `provision-plan.mjs`：
  - 讀 bundle 與 Tool 定義檔並檢查 provisioning 依賴的不變條件（唯讀旗標、必要欄位、同名同版本不重複、policy 格式）；完整 JSON Schema 驗證在開發機由 `assistant validate` 執行（Gateway 映像不另外安裝驗證套件）；
  - 同名同版本且內容相同 → 不變更；任一欄位不同 → 拒絕（逐欄比對，沿用原本的作法）；資料庫中有 bundle 沒列出的版本 → 拒絕；Customer 政策與 bundle 不同 → 拒絕；
  - 保留既有行為：所有衝突先檢查再寫入、`check`／`prepare`／`activate-key` 三種模式。
- `scripts/seed.ts`：移除 `SHINMONE_REFERENCE_TOOL_DEFINITION` 與 `SHINMONE_ADDITIONAL_PERIOD_TOOL_DEFINITIONS`，只保留 mock 與合成客戶（D8）的 Tool。約 20 支核心測試依賴這些 Tool，所以與合成客戶 fixture 一起在 Phase 3A 進行。
- 新模正式環境的 Tool 名稱（`shinmone.kpistats.snapshot.*`）與版本不變，所以 Demo 主機上已登錄的 ToolDefinition 與 CustomerToolPolicy 不需要重建。重跑 provisioning 時應為「無變更」，這也是搬遷驗收的一項。

## D5. `assistant-cli`

- 套件位置：`packages/assistant-cli`。017 只做 `validate`；`init`、`dev`、`eval` 屬於 018。
- **共用規則的方式**：不複製、不另寫。核心中 CLI 需要的規則先抽成不依賴 Nest 與 Prisma 的純函式，Nest service 只包一層呼叫：
  - `src/tools/tool-operation-validation.ts`（Tool 參數驗證、schema 正規化）
  - `src/capabilities/capability-parameter-values.ts`、`capability-binding.rules.ts`、`capability-catalog.build.ts`
  - `src/assistant-experience/assistant-experience.rules.ts`
  - 既有的 pack parser、體驗設定 parser、`query-scope-config`，以及 runtime 的 `OperationManifestRegistry` 原本就是純函式。
- **建置**：以 `tsc`（`rootDir` 為 repo 根目錄）一併編譯 CLI 與上述核心檔案，不使用 tsup，不新增建置工具。`connector-runtime-contract` 是一般相依套件（與 connector SDK 相同，發布到 GitHub Packages），不編入 CLI。執行期不載入 Nest、Prisma 或資料庫 client，由 CLI 測試在子行程中檢查 `require.cache` 確認。
- **`assistant.config.json`**：`schemaVersion`、可選的 `productVersion`、可選的 `paths`（各類檔案的 glob，相對於設定檔目錄；省略時使用 D3 的標準位置）。schema 在 `packages/assistant-cli/schemas/assistant-config.v1.schema.json`。
- `assistant validate [dir]` 先逐檔檢查，再以每個 deploy profile 為一個環境做交叉檢查：
  - Tool 定義、provisioning bundle、deploy profile → JSON Schema；bundle 引用的 Tool 定義檔存在；
  - Capability Pack → pack parser；binding 指向的 Tool 名稱與版本都有定義檔；binding 與 Tool 的 inputSchema 相容（`validateCapabilityCatalogBindings`）；
  - query-scope → `query-scope-config` 的解析與詞彙編譯（不檢查容器內的絕對路徑）；
  - assistant-experience → 體驗設定 parser；
  - Connector manifest → `connector-runtime-contract` 的 manifest validation 與 `OperationManifestRegistry` 的載入檢查；
  - 每個環境（`deploy/<環境>/deploy-profile.json`，與 `prepare-delivery` 交付的內容相同）：`provision/<環境>.json` 的 context 與 Tool 與 profile 一致；Tool 的 `connectorKey`、manifest 的 connectorKey／credential profile／upstream 都與 profile 一致，profile 的每個 operation 都在 manifest 中；Active Pack 存在、啟用、context 相符，active binding 的 Tool 都在 bundle 中；體驗設定以該環境的 Active Pack 做交叉驗證（`validateExperienceAgainstCatalogs`）。
- 錯誤碼：核心規則沿用核心的錯誤碼（`CAPABILITY_PACK_INVALID`、體驗設定的各項錯誤碼等）；核心 parser 只回報通用錯誤時，CLI 回報檔案與錯誤碼，不猜測位置。
- 輸出格式：每個錯誤一行 `<檔案>:<JSON pointer> <錯誤碼> <訊息>`；有錯誤時以 1 結束、用法錯誤以 2 結束；`--json` 輸出機器可讀的結果，供 CI 使用。

## D6. Deploy kit

- `packages/deploy-kit` 收錄 `deploy/demo/` 中與客戶無關的部分：`deploy.sh`、`host-init.sh`、`host-config.sh`、`host-inspect.sh`、`db-tunnel.sh`、`compose.yaml`、`compose.company-nginx.yaml`、`connector.Caddyfile`、Nginx 路由範例、`config/*.env.example`、`provision/`。kit 的 `compose.yaml` 不含 build context（只部署已載入的映像），所以不再需要 `compose.images.yaml`。
- **Deploy profile**（客戶 repo 的 `deploy/<environment>/deploy-profile.json`，schema 在 `packages/assistant-cli/schemas/`）提供所有客戶專屬的值：compose project 名稱、Connector 映像、context、Connector operation、binding 與 credential profile、upstream、Connector 額外環境變數（例：`SHINMONE_RUNTIME_TOOL_MODE`，由 compose 移到 `connector.env`）、IDX MenuDetail 路徑、Active Pack 與體驗設定的來源。產品固定值（Gateway 與 Connector 服務身分）留在 kit。
  - `host-init.sh` 依 profile 在 `compose.env` 寫入 `DEMO_COMPOSE_PROJECT`、`DEMO_CONNECTOR_IMAGE`；`compose.yaml` 以這兩個變數設定 project 名稱與 Connector 映像。
  - `host-config.sh` 依 profile 產生 env。以新模的 profile 比對改寫前後的輸出：bridge／core／gateway env 與 `identity-plan.json` 完全相同，`connector.env` 只多出 `SHINMONE_RUNTIME_TOOL_MODE`。
  - `deploy.sh preflight` 新增兩項檢查：主機上既有 Assistant 容器的 compose project 必須等於 `DEMO_COMPOSE_PROJECT`；`connector.env`（manifest、credential profile、額外環境變數）、`core.env`（Pack 路徑）與已上傳的 Active Pack 必須與交付的 profile 一致。
  - 環境變數維持 `DEMO_` 前綴，避免切換時更動現有主機的 `compose.env`。
- `prepare-delivery.mjs`（取代 `prepare-delivery.sh`）：從客戶目錄組出交付目錄，內容包括 kit、`customer/deploy-profile.json`、`provision/`（bundle 的 Tool 路徑改為交付目錄內的 `tools/...`）、體驗設定、`packs/`、可選的映像 tar（檢查 sha256），以及列出每個檔案 sha256 的 `DELIVERY.json`。輸出目錄必須是空的；bundle 與 profile 的 customer 或 operation 不一致時拒絕。
- 核心 repo 的 `deploy/demo/` 只剩過渡期說明（`build-images.sh` 已由 `scripts/release.mjs` 與 `export-images` 取代並移除）。新模 Demo 主機的 `compose.local.yaml`（指定 PostgreSQL 18 的 volume）是主機上的檔案，不進 repo，切換時保留在主機的部署目錄。

## D7. 發布流程與版本

- 產品版本從 `1.0.0` 開始，採嚴格 semver。破壞相容的變更（connector-sdk 公開介面、integration 進入點合約、Tool 定義或 bundle schema、映像入口）都必須升 major。
- 發布位置：公司 GitHub 組織 Ideaxpress（npm scope `@ideaxpress`、映像 `ghcr.io/ideaxpress`；GitHub Packages 要求 npm scope 等於擁有者）。位置集中在 `packages/deploy-kit/registry.json`，`scripts/release.mjs` 與 `export-images` 共用；各套件的 `publishConfig.registry` 必須與它相同（`npm run test:release` 檢查）。發布用的 token 屬於公司組織的成員帳號，只存在開發機。
- `scripts/release.mjs`，分兩步，讓版本變更是一般的人工 commit：
  1. `prepare <version>`：設定各套件的版本（含彼此的相依與 lock 檔），在 `docs/release/CHANGELOG.md` 新增段落，內容是上一個 `v*` tag 之後 `feat`／`fix`／`perf`／`refactor` commit 的草稿（`!` 與 `BREAKING CHANGE` 列為「破壞相容」）；人工檢查、改成給客戶看的說法並刪除草稿標記後 commit（標記未刪則 `publish` 拒絕）；
  2. `publish <version>`：確認工作區乾淨、版本與 CHANGELOG 一致、tag／npm／映像都尚未使用；建置並打包套件（沿用 `pack-packages.mjs`，tarball 留在 `.release/<version>/`），以 buildx 建置 linux/amd64 映像；推送映像、發布 npm 套件，最後建立本機 tag `v<version>`（由人工 push）。`--dry-run` 只建置與打包，不連 registry。

  任一步驟失敗時，該版本號視為作廢，不得補推。先在開發機執行，GitHub Actions 列為之後的改進。
- `deploy-kit` 提供 `export-images <version>`，把指定版本的映像匯出為 tar 與 sha256，取代現在的 `build-images.sh` 交付用途。
- 相容性政策寫在 `docs/release/compatibility.md`：版本號規則、各合約的升版規則、客戶 repo 如何鎖定與升級版本。

## D8. 合成客戶

- 名稱：`company-x`（integration `company-x-erp-assistant`）、`company-y`（integration `company-y-erp-assistant`）；兩者刻意使用相同的 hostApp `erp-portal`，以及相同的 `organizationId`、`actorId`（憲章 C2），用於跨客戶隔離測試。
- `company-x`、`company-y` 是虛構的測試客戶，不對應任何真實客戶；刻意不用 A、B，以免與核心既有的測試客戶 `customer-a`、`customer-b` 混淆。
- 位置：
  - `examples/customer-company-x/`：完整的客戶 repo 範例（D3 的結構：設定檔與 `connector/`），供 `assistant validate`、新客戶參考，以及證明 SC-004。`connector/` 只依賴 `connector-sdk`；`scripts/verify-example-connector.sh` 以 `scripts/pack-packages.mjs` 打包 SDK 與 contract（把套件之間的 `file:` 相依改為版本範圍），在 repo 以外的乾淨目錄安裝、編譯、測試，建置映像並檢查 `/ready`，再確認 manifest 不符時拒絕啟動。Runtime 環境由 `scripts/example-connector-env.mjs` 依 deploy profile 產生（與 deploy-kit `host-config.sh` 的對應相同，金鑰為臨時公鑰）。
  - `test/fixtures/synthetic-customers/company-y/`：第二個虛構客戶的 Pack、query-scope（合成詞彙）、體驗設定、Tool 定義、bundle。
- 合成客戶的業務語意全部是虛構的，不得從新模資料改名而來，以免核心 repo 間接留下新模的業務詞彙。
- 核心既有的合成 Customer A（`customer-a`／`integration-erp`、`integration-a`）原本就使用通用的 `work-orders` 工單領域。只需要「依期間查工單數」的核心測試沿用 Customer A 的 fixture（`test/fixtures/capability-packs/customer-a-*.v1.json`），不改用 company-x；新模專屬的 customerId、integrationId、hostApp、選單 ID（`SCM_*`）與端點不得出現在核心。`company-x`／`company-y` 用於客戶 repo 形式的資料（CLI、example connector）與 3B 改寫的跨客戶測試。

## D9. 本機開發

- `dev/local-assistant`：移除 `local-shinmone-mode.mjs` 與新模 tool mode 的切換，預設以合成客戶 `company-x` 啟動，connector 使用 `examples/customer-company-x`。
- `dev/connector-local`：同上，改用合成客戶。
- 018 完成前，新模的本機開發改用 Demo 主機驗證（見 D10）；新模 repo 的 README 寫明這段過渡期的作法。
- 本機要跑哪個客戶，由客戶 repo 的 `deploy/<env>/deploy-profile.json` 決定（`LOCAL_CUSTOMER_REPO`、`LOCAL_CUSTOMER_ENVIRONMENT`，預設 `examples/customer-company-x`／`demo`）。`local:start` 依 profile 編譯客戶 connector、產生 runtime／backend／bridge 三份 env，並以 deploy-kit 的規則寫入 Customer、ToolDefinition 與 Customer Tool policy；Gateway 的本機信任設定與 Bridge 的 session 驗證都讀產生的 `bridge.env`。
- 客戶的上游與 IDX 位址只放在本機、不進版控的 `dev/connector-local/.env`（`LOCAL_UPSTREAM_TARGET`、`LOCAL_IDX_UPSTREAM_ORIGIN`），沒設定時服務仍可啟動，但不會轉到任何客戶系統。017 的本機只做到「服務能啟動、doctor 通過」；假 IDX、假上游 API 與本機問答工具屬於 018。

## D10. 搬遷與切換

依下列順序進行，每一步完成後核心的 `npm test` 都必須維持全數通過：

1. 建立 SDK、基底映像入口、`assistant-cli validate`、deploy-kit、Tool 定義 schema，此時新模仍在核心 repo，並改用這些新介面（證明介面足夠）。
2. 建立合成客戶與 `examples/customer-company-x`，把核心測試從新模 fixture 改用合成客戶（D11 對照表）。
3. 發布 `1.0.0-rc.1`（已完成，Gate 4）。
4. 在 `idx-shinmone-scm-backend` 建立 `assistant/`，搬入 D1 的內容，以 `1.0.0-rc.1` 完成 validate、Connector 測試、映像建置。
5. 部署到 Demo 主機：
   - 先記錄搬遷前的回歸結果（題組：KPIStats today／thisWeek／thisMonth、追問、跨公司拒絕、權限不足、比較兩期間拒絕）；
   - 這是對現有部署的升級（rollout），不是重新安裝：沿用同一台主機、同一個資料庫與既有資料。新模的 compose override 必須保留原本的 compose project 名稱（`shinmone-assistant-demo`）與 volume 名稱，否則 compose 會建立新的空資料庫；`deploy.sh preflight` 加上檢查，project 名稱或 volume 不符時拒絕部署；
   - provisioning `check` 必須回報「無變更」；
   - 以 `deploy.sh` rollout 切換映像，重跑題組並比對回答、拒答原因與 audit 事件類型。
6. 回歸一致後，從核心 repo 移除新模內容，並做一次全 repo 檢查（D12）。
7. **回復方式**：保留搬遷前的映像 tar。回歸不一致時以 rollout 切回舊映像；資料庫沒有 schema 變更（Demo 目前版本之後沒有新增 migration），不需要回復。
8. 核心移除新模並通過 Gate 5 後，017 結案。正式版 `1.0.0` 延後到 Feature 018 與核心對話能力加強之後發布（2026-12-07 決定，見 tasks T028）；在那之前 Demo 維持 `1.0.0-rc.1`，需要時發布 `1.0.0-rc.N`。

## D11. 測試對照表

**`customers/shinmone/test/`**

| 測試 | 驗證內容 | 去處 |
| --- | --- | --- |
| `contract/shinmone-assistant-experience.contract` | 體驗設定結構、與 Pack 交叉驗證、追問排除剛回答的期間 | 結構與交叉驗證 → `assistant validate`；追問規則 → 新模 repo 資料測試 |
| `contract/shinmone-kpistats-demo-http.contract`（758 行） | 期間 binding 不符、兩期間比較拒答、無選單權限、副作用 Tool、Policy 停用、跨客戶、History 隔離、legacy session | 全部是 Core 通用行為 → 核心合成客戶測試（`test/contract/synthetic-period-dashboard-http.contract.spec.ts`） |
| `contract/shinmone-kpistats-demo.contract` | 不核准參數與上游錯誤、輸出 metadata 與 Result Policy、wire contract | manifest 回應檢查 → 新模 repo connector 測試；Result Policy → 核心合成客戶測試 |
| `contract/shinmone-kpistats-local-provisioning.contract` | 本機 provisioning 的 idempotent、原子切換、其他 Integration 啟用時拒絕、NULL session 守門 | 通用規則（idempotent、內容不同即拒絕）已由 deploy-kit 的 `provision-plan` 測試涵蓋，其他 Integration 啟用時拒絕沿用 `provision.mjs` 既有檢查；原子切換與 NULL session 守門只屬於本機的模式切換腳本，隨 D9 一起移除 |
| `contract/shinmone-kpistats-postgres-http.contract` | Session 擁有權持久化與跨 Integration 拒絕 | 核心合成客戶測試 |
| `contract/shinmone-kpistats-staged-config.contract` | 三個期間 binding、回應資料拒絕、不支援歷史期間 | binding 數量與期間 → 新模 repo 資料測試；回應拒絕 → 新模 repo connector 測試 |
| `integration/shinmone-assistant-experience` | 開場、Quick Reply、權限、追問、點選解析 | Core 行為 → 核心合成客戶測試；新模的實際選項 → 018 黑箱 eval，過渡期以 Demo 回歸題組驗證 |
| `integration/shinmone-assistant-trust-negative`（380 行） | C01 公司範圍、權限、否定句、複合句、追問重新驗證、audit 失敗時不執行 | 引擎行為 → 核心合成客戶測試（合成詞彙）；新模詞彙的實際判斷 → 018 黑箱 eval，過渡期以 Demo 回歸題組驗證 |
| `integration/shinmone-connector-deployment` | 部署 tuple 精確解析、拒絕 wildcard 與重複 | 核心合成客戶測試 |
| `integration/shinmone-permission-company-gap` | IDX 選單投影、host-context 不符、公司證明缺口 | 核心合成客戶測試（IDX 屬於核心） |
| `integration/shinmone-reference-vertical`（527 行） | Bridge 到 Connector 的完整垂直流程 | 核心以 `examples/customer-company-x` 改寫；新模的完整流程 → 018 黑箱 eval＋Demo 回歸 |
| `unit/shinmone-c01-query-scope.policy` | 新模範圍設定涵蓋所有期間與 binding | 檔案有效性 → `assistant validate`；涵蓋檢查 → 新模 repo 資料測試 |

**`apps/customer-connector-runtime/test/integrations/shinmone-*.spec.ts`（5 支，577 行）**：全部搬到新模 repo 的 `connector/test/`，改 import `connector-sdk` 與 `connector-sdk/testing`。搬遷時若遇到 SDK 沒有匯出的內部模組，代表 SDK 介面缺漏，應補進 D2 的公開入口，不得在新模 repo 直接引用內部檔案。

**核心中提到新模的測試**：

| 類型 | 檔案 | 處理 |
| --- | --- | --- |
| 讀取新模 Pack 或 fixture | `connectors-module`、`llm-tool-selection`（unit／live）、`feature011-capability-resolution`（integration／eval）、`feature011-*`、`query-scope-validation`、`query-scope-composition`、`customer-tool-policy`、`local-permission-scope-propagation`、`feature009-customer-b-portability`；`test/support/feature011-direct.fixture`、`us1-test-app.helper` | 改用 D8 合成客戶 fixture |
| 只用新模字串當測試值 | Gateway、Identity Bridge、`connector-runtime-contract` 的測試，以及 runtime 的 `diagnostics` 測試 | 改成合成客戶的 ID |
| 守門測試 | `shinmone-reference-boundary.guard`、`query-understanding-generic-routing.guard`、runtime `generic-runtime-customer-neutrality`、contract `package-isolation` | 移除寫死的新模字樣；只剩新模字樣的檢查整支刪除（D12） |

## D12. 架構守門

- 不新增客戶識別字的自動守門測試與 denylist：清單本身就會把客戶名稱寫進核心 repo，且每多一個客戶就要維護一次。
- 改為移除時做一次全 repo 檢查（客戶名稱、customerId、integrationId、hostApp、端點片段、主機位址），有出現的地方就改成合成值或刪除。例外：已凍結的 `specs/`、`docs/` 中標記為歷史紀錄的段落。
- 既有守門測試中寫死的新模字樣直接拿掉；拿掉後已無檢查內容的（runtime `generic-runtime-customer-neutrality`、`shinmone-reference-boundary.guard`）整支刪除。
- 之後的客戶內容由 code review 與 `AGENTS.md` 的規則把關。
- `apps/customer-connector-runtime/test/architecture/sdk-boundary.spec.ts`：`examples/` 與 SDK 的使用者不得 import `src/` 路徑；`exports` 只開放 `.` 與 `./testing`。

## D13. 文件

- `AGENTS.md`：移除 `customers/<customer>/` 放置規則與已知例外清單，改為「客戶資料放在各自的客戶 repo；核心不得出現客戶專屬內容」。
- `docs/customer-onboarding/`：保留串接流程與審核規則（`AUTO_EXTRACTED`／`AI_INFERRED`／`HUMAN_VERIFIED`），檔案位置改為客戶 repo 的結構（D1）。完整的串接工程師指南在 018 撰寫。
- 新增 `docs/release/compatibility.md`（D7）與 `docs/release/CHANGELOG.md`。

## 附錄 A. 新模測試的逐項對照（T017）

依 D11 改寫後，每個原本的 `it` 對應到的新測試。「新模 repo」表示 Phase 5（T023）搬到新模 repo；「018 eval」表示由 018 黑箱 eval 驗證，過渡期以 Demo 回歸題組驗證。

### `integration/shinmone-connector-deployment`（已刪除）

| 原本的 `it` | 去處 |
| --- | --- |
| resolves only the complete five-part active tuple and declares one exact operation version | `test/unit/connector-deployment.registry`：resolves only the exact five-part active tuple；`test/unit/productized-adapter-binding.registry`：parses one exact adapter-to-instance binding |
| rejects wrong %s without fallback（5 個欄位） | `test/unit/connector-deployment.registry`：does not resolve when only %s differs, and never falls back（新增） |
| rejects inactive, wildcard, duplicate, and undeclared-operation reference configuration | `test/unit/connector-deployment.registry`：never resolves inactive entries、rejects wildcard／wildcard instance（新增）、rejects an exact duplicate；operation 宣告由 adapter binding 測試的精確比對涵蓋 |

### `integration/shinmone-permission-company-gap`（已刪除）

| 原本的 `it` | 去處 |
| --- | --- |
| projects Dashboard read from the presence of a native MenuDetail menu | `test/integration/idx-permission-company-boundary`：projects menu read from the presence of a native MenuDetail menu（company-x 範例的 Tool 與選單） |
| prechecks the required Dashboard scope before Tool execution（3 組） | 同上：prechecks the Tool's required menu scope before execution |
| rejects a mismatched Customer/integration/HostApp/organization | 同上，跨客戶的值改用 company-y |
| documents the current company-proof gap | 同上 |

### `integration/shinmone-assistant-experience`（已刪除）

| 原本的 `it` | 去處 |
| --- | --- |
| opens the dashboard with the greeting and all four Quick Replies | Core 行為：`test/integration/assistant-experience-active-pack`（company-x 範例的 Pack、體驗設定與 Tool）；新模的實際問句與選項：018 eval |
| offers only the overview on another page | 頁面範圍：`test/unit/assistant-experience.service`：applies page scope only when the page module matches；新模的頁面設定：018 eval |
| offers nothing without the dashboard permission | `test/integration/assistant-experience-active-pack`：offers nothing without the Tool permission |
| suggests the dashboard questions after an overview regardless of page | 同上：suggests the capability questions after an overview |
| suggests other periods after answering %s（3 組） | 同上：suggests follow-ups declared for warehouse %s；「不重複剛回答的期間」：`test/unit/assistant-experience.service`：drops a follow-up that would repeat the answered request；新模的追問組合：新模 repo 資料測試（D11） |
| resolves every shown choice and refuses every choice when nothing is shown (SC-001) | `test/integration/assistant-experience-active-pack`：resolves every shown choice and refuses every choice without permission |

### `contract/shinmone-kpistats-demo.contract`（已刪除）

| 原本的 `it` | 去處 |
| --- | --- |
| uses an exact, fixed $wire period and projects six approved KPIs（3 組） | `test/contract/synthetic-period-dashboard.contract`：uses an exact, fixed $wire period and projects every approved metric（虛構的期間儀表板 fixture `test/support/synthetic-period-dashboard.fixture`） |
| rejects unapproved arguments, unknown fields, missing data, null data and upstream errors | 同上（通用的 manifest 與回應檢查）；新模 manifest 本身的回應檢查：新模 repo connector 測試 |
| keeps output metadata bounded and applies the existing Result Policy | 同上 |
| rejects an incomplete structured wire contract | 同上 |

### `contract/shinmone-kpistats-demo-http.contract`（已刪除）

改寫為 `test/contract/synthetic-period-dashboard-http.contract`：測試流程與斷言不變，資料改為虛構的期間儀表板（`test/support/synthetic-period-dashboard.fixture`，訂單統計：未出貨、已出貨、退貨訂單與準時出貨率）與 Customer A 的 `customer-a-dashboard-periods` Pack；跨客戶隔離的同名能力一併改名（`customer-b-context-isolation` 的 capability 改為 `dashboard.period-metrics`）。

| 原本的 `it` | 新測試中的對應 |
| --- | --- |
| passes approved %s through exact period and six-field Evidence（6 組） | passes approved %s through exact period and every-metric Evidence（4 組，每項指標一組） |
| keeps %s grounded in the same approved response（3 組） | 同名 |
| rejects a model-selected period that does not match its exact Binding | 同名 |
| never executes a valid but wrong-period Tool for %s（3 組） | 同名 |
| does not answer a two-period comparison using a one-period Tool | 同名（問句改為「本週跟上週訂單筆數相比呢？」，以核心詞庫可辨識的資源詞觸發同一條判斷） |
| allows a verified follow-up to move from today to %s（2 組） | 同名 |
| does not offer or execute a Demo Tool without the synthetic menu permission | does not offer or execute a dashboard Tool without its permission |
| rejects a model-selected side-effect Tool outside the Demo capability and read-only registry | rejects a model-selected side-effect Tool outside the dashboard capability and read-only registry |
| does not let the read-only Demo identity confirm an existing write Draft or approve a write request | does not let the read-only dashboard identity confirm … |
| never attaches Evidence from %s（5 組） | 同名 |
| does not execute when the isolated Customer Tool Policy is disabled | does not execute when the Customer Tool Policy is disabled |
| does not let another Customer use the Demo session or its Evidence | does not let another Customer use the dashboard session or its Evidence |
| keeps same-named capabilities isolated across two Customers through selection and runtime | 同名 |
| does not inherit a query across actor, organization, session, integration, or revoked permission | 同名 |
| does not expose same-session History to a different Integration | 同名 |
| does not let any Integration claim a legacy session without persisted ownership | 同名 |
| persists the signed Integration and rejects an Integration supplied in the request body | 同名 |
| keeps an ambiguous follow-up closed when prior model delivery or grounding cannot be verified | 同名 |
| carries verified query context through four HTTP turns while fetching fresh Evidence | 同名 |

### `contract/shinmone-kpistats-postgres-http.contract`（已刪除）

改寫為 `test/contract/synthetic-period-dashboard-postgres-http.contract`（同樣需要 `ASSISTANT_ISOLATED_PG_URL`，未設定時跳過），資料替換同上。

| 原本的 `it` | 新測試中的對應 |
| --- | --- |
| keeps persisted Session ownership closed across Integration, Customer, Actor, and legacy NULL sessions | 同名 |
| persists four HTTP/SSE turns and rejects cross-Integration or legacy access | 同名 |

### `integration/shinmone-assistant-trust-negative`（已搬移）

以 `git mv` 搬到 `test/integration/query-scope-trust-negative`：Pack 原本就是 Customer A 的合成 fixture，公司範圍詞彙由新模的 `company-scope.local.v1.json` 改為核心的合成詞彙（`test/fixtures/query-scope/synthetic-company-scope.v1.json`，經 `test/support/query-scope.fixture` 的 `syntheticQueryScopeRegistration()`）；request ID 與標題去掉客戶名稱。下列 19 個 `it`（含參數化共 30 個案例）名稱與斷言皆不變，全部通過。新模詞彙本身的實際判斷 → 018 eval（過渡期以 Demo 回歸題組驗證）；新模範圍設定涵蓋所有期間與 binding → 新模 repo 資料測試（D11 `unit/shinmone-c01-query-scope.policy`）。

| 原本的 `it`（新測試中同名） |
| --- |
| preserves the ordinary current-month C01 query with Dashboard read |
| denies a signed actor without Dashboard read before a Tool starts |
| rejects a signed identity with no permission claim before a Tool starts |
| does not execute the Customer A Tool for a mismatched %s（3 組） |
| does not let a natural-language request for another company change the signed Customer scope |
| does not execute C01 for an unverified %s（2 組） |
| does not mistake a negated other-company request for a cross-company lookup |
| keeps an explicit current-company C01 lookup executable |
| allows an ordinary C01 phrasing without inventing a company target: %s（4 組） |
| does not execute C01 after excluding the signed company: %s（4 組） |
| clarifies a compound current/other-company request before a Tool starts |
| fails closed when the required Customer policy is %s（3 組） |
| revalidates a follow-up instead of inheriting the prior current-company result |
| keeps a supported current-company C01 follow-up on the normal candidate gate |
| keeps an unknown follow-up target as clarification without inventing a scope denial |
| does not continue to Tool execution when a deny-only scope audit cannot be written |
| revalidates a clarification continuation before allowing a Tool |
| does not turn a denied other-company turn into a current-company follow-up execution |
| executes an authorized Customer B Tool while Customer A scope registration is active |

### `integration/shinmone-reference-vertical`（已搬移並改寫）

以 `git mv` 搬到 `test/integration/example-customer-vertical`，改用 `examples/customer-company-x` 範例：Connector 為範例自己的 integration（`connector/src`，`X-Api-Key` 套用方式）與 manifest；Core 載入範例的 Pack，測試資料庫以範例的 provisioning bundle 寫入 Customer、ToolDefinition 與 CustomerToolPolicy（`test/support/example-customer.fixture`，與 deploy-kit `provision.mjs` 相同）；Bridge 的 IDX 選單為 `COMPANY_X_INVENTORY`。需要 PostgreSQL。

| 原本的 `it` 中的驗證 | 新測試中的對應 |
| --- | --- |
| Bridge exchange、IDX MenuDetail、Connector binding | 同（範例的 binding provider） |
| 真實問題經 discovery 解析到 Tool，簽章的 central 與 Connector 呼叫，上游請求帶 `Authorization: Bearer` | 「北倉有幾個品項低於安全庫存？」經範例 Pack 解析到 `company-x.inventory.low-stock`（`warehouse=north`）；上游請求帶 `X-Api-Key`、不帶 `Authorization` |
| 今天、本週兩個期間各一次 | 南倉一次（`warehouse=south`） |
| Runtime 未就緒時 `tool_call_failed`、no_answer、不呼叫上游 | 同 |
| ToolCall、EvidenceRef、AnswerDecision 的持久化內容 | 同（範例 Tool 的 Result Policy：`lowStockItems`、`metricKey`） |
| 回應不含 native token、connectorContextRef、entry、內部 typ | 同，另檢查不含 `X-Api-Key` |
| `FEATURE009_LOCAL_BROWSER_REHEARSAL`：以新模前端 worktree 進行的本機瀏覽器演練 | 新模 repo（屬新模前端的整合演練）；核心不保留 |

範例本身補正兩處，讓照範例建立的客戶可以正確運作：Tool 的 `outputSchema` 改為與 manifest 抽取結果一致（`metricKey`、`lowStockItems`）並加上 Result Policy；Pack 的 aliases 加上「低於安全庫存」，讓範例問句可被解析。新增 `test/integration/example-customer-resolution`（VM 可執行）：範例 Pack 解析北倉與南倉的問句，範例 manifest 的請求對應與抽取結果經 Result Policy 投影。
