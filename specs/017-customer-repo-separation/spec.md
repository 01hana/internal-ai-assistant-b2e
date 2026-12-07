# Feature Specification: Feature 017 — Customer Repo Separation

**Canonical Feature Path**: `specs/017-customer-repo-separation`
**Feature Branch**: `017-customer-repo-separation`（自 main 分出）
**Created**: 2026-11-30
**Status**: Draft
**Predecessor Baseline**: main（016 已合併）

## Problem Statement

目前每個客戶的串接資料都放在本 repo：`customers/<客戶>/`、`apps/customer-connector-runtime/integrations/<客戶>/`、`scripts/seed.ts` 的 Tool 定義，以及 `deploy/demo/`。接下來會有多個專案，各由不同工程師負責串接；如果大家都在本 repo 開發，客戶專屬的程式碼會混進產品，工程師也能看到其他客戶的業務語意與驗收紀錄，核心的改動也難以把關。

017 讓本 repo 只保留產品核心，並發布有版本號的映像檔與套件。每個客戶改用獨立 repo，只依賴已發布的產物，不需要取得核心原始碼。017 以新模（Shinmone）作為第一個搬出去的客戶，證明這個模式可行。

## Scope and Authority

- **核心 repo 只放產品**：Core、Gateway、Identity Bridge、Connector Runtime、合約套件、管理後台 API。017 完成後，核心 repo 的程式碼、測試、腳本與文件都不得出現新模的名稱、端點或業務詞彙（`docs/` 中描述歷史的段落與已凍結的 `specs/` 除外）。
- **客戶 repo 只依賴已發布產物**：映像檔、npm 套件（含部署工具 deploy-kit）與 JSON Schema。客戶程式不得 import 核心 repo 的原始碼路徑。
- **發布位置**：GitHub Packages（映像檔發布到 ghcr.io，npm 套件發布到 npm.pkg.github.com）。客戶主機連不到 registry 時，沿用現有的 tar 匯出方式交付。
- **行為不變**：搬遷後，新模 Demo 主機對同一組問題的回答、權限判斷與 audit 紀錄，必須和搬遷前一致。
- **不在本 feature 範圍（列入 Feature 018）**：`assistant init`／`assistant dev up` 與完整本機環境、客戶 repo 範本、黑箱對話 eval 執行器、串接工程師指南、發布前端 SDK（屬於 `internal-ai-assistant` repo）。

## User Scenarios & Testing

### User Story 0 — 開發基線（Priority: P0）

1. **Given** 開啟 `specs/README.md`，**then** 017 列為進行中；`.specify/feature.json` 指向 017。

### User Story 1 — Connector SDK 公開介面（Priority: P1）

身為客戶串接工程師，我只要安裝一個套件，就能撰寫客戶 Connector（credential provider、credential strategy、runtime 註冊、啟動），不必參考 Connector Runtime 的內部檔案。

**Independent Test**: 在核心 repo 以外的目錄，只安裝已打包的 `connector-sdk`，就能編譯並啟動一個合成客戶的 Connector，且通過 `/ready` 檢查。

1. **Given** 現有新模 integration 用到的 runtime 內部介面（`createCustomerConnectorRuntimeApplication`、`CredentialProvider`、`executionScopedCredentialMaterial`、`BindingRevocationReason`、`CredentialProfileConfiguration`、`MappedReadRequest` 等），**then** 這些介面都由 `@ideaxpress/connector-sdk` 匯出，型別與行為不變。
2. **Given** 客戶 integration 的程式碼，**when** 它 import Connector Runtime 的 `src/` 路徑，**then** 架構守門測試失敗。
3. **Given** SDK 的公開介面有不相容的變更，**then** 必須升 major 版本，並寫進 CHANGELOG。

### User Story 2 — Connector Runtime 基底映像（Priority: P1）

身為客戶串接工程師，我的 Connector 映像檔是從產品的基底映像延伸建置，只加入自己編譯好的 integration。

**Independent Test**: 用基底映像加上合成客戶的 integration 建置映像，啟動後 `/ready` 回報 `productionReady: true`；基底映像單獨啟動時，以明確的錯誤拒絕啟動。

1. **Given** 基底映像，**then** 裡面不含任何客戶的 integration，Dockerfile 也沒有寫死任何客戶的入口。
2. **Given** 客戶映像依約定把 integration 放在固定位置（例如 `/app/integration/`），並匯出註冊函式，**when** 容器啟動，**then** runtime 載入該 integration 並啟動。
3. **Given** integration 不存在、缺少註冊函式，或 manifest 與 credential profile 設定不符，**then** runtime 拒絕啟動（fail closed），錯誤訊息指出原因。

### User Story 3 — Tool 定義檔案化（Priority: P1）

身為客戶串接工程師，我在客戶 repo 裡以檔案撰寫 Tool 定義與 provisioning 設定（Customer、Integration、TrustProfile、CustomerToolPolicy），部署時由產品提供的 provisioning 指令寫入，不需要修改核心的 `scripts/seed.ts` 或部署腳本。

**Independent Test**: 以一份 Tool 定義檔執行 provisioning 指令 → Tool Registry 出現該 Tool 與版本；再執行一次不會重複建立；同名同版本但內容不同時拒絕。

1. **Given** Tool 定義檔（名稱、版本、說明、input／output schema、discovery metadata、唯讀標記），**then** 有公開的 JSON Schema，且 provisioning 前會用它驗證。
2. **Given** 同名同版本的 Tool 已登錄且內容相同，**then** 指令不做任何變更（idempotent）；內容不同時拒絕，要求提升版本號。
3. **Given** Tool 定義宣告為非唯讀，**then** 指令拒絕登錄（延續「第一階段只開唯讀」的產品原則）。
4. **Given** 登錄 Tool，**then** 不會授權給任何 Customer；授權仍由 CustomerToolPolicy 另外 provisioning。
5. **Given** `scripts/seed.ts`，**then** 只保留開發與測試用的 mock Tool，不含任何客戶的 Tool。

### User Story 4 — 離線驗證客戶設定（Priority: P1）

身為客戶串接工程師，我不必啟動整套系統，就能確認自己寫的 Capability Pack、query-scope、assistant-experience、Tool 定義與 Connector manifest 是否正確。

**Independent Test**: 在客戶 repo 執行 `assistant validate` → 正確的設定通過；故意寫錯一個欄位時，指出檔案、路徑與錯誤碼，並以非 0 結束。

1. **Given** `assistant validate`，**then** 使用的是和 Core、Connector Runtime 執行時相同的 parser 與 validator，不另寫一套規則。
2. **Given** assistant-experience 引用了 Capability Pack 中不存在或非 active 的能力，**then** 驗證失敗（與 013 provisioning 的交叉驗證規則相同）。
3. **Given** 驗證通過，**then** 只代表結構與交叉引用正確，不代表業務語意已審核；`HUMAN_VERIFIED` 規則照舊。

### User Story 5 — 發布產物（Priority: P1）

身為產品開發者，我執行一次發布流程，就能產生同一版本號的全部映像檔與套件，並推上 GitHub Packages。

**Independent Test**: 在乾淨的機器上，只用 GitHub 帳號與發布的版本號，就能拉下所有映像檔與套件。

1. **Given** 一次發布，**then** 產生同一產品版本號的映像檔（assistant-core、gateway、identity-bridge、connector-runtime-base）與 npm 套件（connector-sdk、connector-runtime-contract、internal-identity-contract、assistant-cli、deploy-kit），以及 JSON Schema。
2. **Given** 已發布的版本，**then** 不得覆蓋；修正只能發新版本。
3. **Given** 一個版本，**then** CHANGELOG 列出變更，並註明相容性等級（patch／minor／major）。相容性政策寫在 `docs/`。
4. **Given** 客戶主機連不到 registry，**then** 能把指定版本的映像檔匯出成 tar 與 sha256，沿用現有的交付流程。

### User Story 6 — 新模搬到獨立 repo（Priority: P1）

身為產品開發者，我把新模的所有客戶資料搬到新模後端 repo 的 `assistant/` 資料夾（`idx-shinmone-scm-backend/assistant/`，下稱「新模 repo」），核心 repo 不再含有新模。

**Independent Test**: 核心 repo 執行「無客戶殘留」守門測試通過；新模 repo 用已發布的產物完成 validate、Connector 測試、映像建置；以新映像部署到 Demo 主機後，回歸題組的結果與搬遷前一致。

1. **Given** 新模 repo，**then** 包含現在的 `customers/shinmone/` 全部內容、Connector integration 與其測試、Tool 定義檔、provisioning 設定，以及 Demo 主機的新模部署設定（compose override、env 範本）。通用的部署腳本改由 deploy-kit 提供。
2. **Given** 核心 repo，**then** 移除上述內容；原本使用新模 fixture 的核心測試改用合成客戶 fixture，並保留同樣的驗證強度（跨客戶隔離、權限、trust 反向案例）。
3. **Given** 現有的新模測試，**then** 每一支都要有去處，不得直接刪除：
   - 只驗證設定格式 → 改由 `assistant validate` 涵蓋；
   - 驗證 Connector 程式 → 留在新模 repo，只依賴 connector-sdk；
   - 驗證 Core 的通用行為（例如 trust 反向、公司範圍缺口）→ 改寫成核心的合成客戶測試；
   - 需要完整系統才能驗證的業務情境 → 列入 018 的黑箱 eval，並在新模 repo 記錄暫時的人工驗證方式。
   對照表記錄在 `design.md`。
4. **Given** `dev/local-assistant`，**then** 移除新模專屬模式，核心的本機開發改用合成客戶。
5. **Given** `AGENTS.md` 與 `docs/customer-onboarding/`，**then** 改寫為「客戶資料放在各自的客戶 repo」，移除 `customers/` 的放置規則。

## Edge Cases

- 客戶 repo 鎖定的核心版本比主機上的 Core 新或舊：Connector 與 Core 之間的合約版本不相容時，啟動或第一次呼叫就以明確錯誤失敗，不可靜默降級。
- 兩個客戶 repo 對同一部署登錄同名 Tool：因為每個客戶是獨立部署，正常不會發生；若發生，依 US3-2 規則處理。
- 發布中途失敗（部分映像已推上）：該版本視為無效，不得被客戶 repo 引用；重發時使用新版本號。
- GitHub Packages 權限：串接工程師只拿到讀取權限，不能發布。
- 核心 repo 之後轉移到公司的 GitHub：套件與映像檔的位置會改變，客戶 repo 只需修改 registry 設定。

## Requirements

### Functional Requirements

- **FR-001**: Connector Runtime 必須透過 `connector-sdk` 套件提供所有客戶 integration 需要的介面；客戶程式 import runtime 內部路徑時，必須由架構測試擋下。
- **FR-002**: Connector Runtime 必須提供不含任何客戶的基底映像，並依固定約定載入客戶 integration；載入失敗必須 fail closed。
- **FR-003**: Tool 定義必須可由檔案提供，並有公開 JSON Schema；provisioning 指令必須 idempotent、拒絕同版本不同內容，也必須拒絕非唯讀的 Tool。
- **FR-004**: `scripts/seed.ts` 不得包含任何客戶的 Tool 定義。
- **FR-005**: `assistant validate` 必須以 Core 與 Connector Runtime 實際使用的 parser 與 validator，驗證 Capability Pack、query-scope、assistant-experience、Tool 定義與 Connector manifest，並輸出檔案、路徑與錯誤碼。
- **FR-006**: 發布流程必須以單一產品版本號產生全部映像檔、npm 套件與 JSON Schema，推到 GitHub Packages，且不得覆蓋已發布的版本。產品版本從 1.0.0 開始，採嚴格 semver。
- **FR-007**: 必須能把指定版本的映像檔匯出為 tar 與 sha256，供離線主機使用。
- **FR-008**: 核心 repo 必須有守門測試，確認程式碼、測試、腳本與現行文件中不含新模的名稱、端點或業務詞彙（守門測試自己的客戶識別字清單除外）。
- **FR-009**: 原本使用新模 fixture 的核心測試，必須改用合成客戶 fixture，並維持跨客戶隔離（至少兩個 Customer）、權限與 trust 反向案例的驗證。
- **FR-010**: 新模 repo 必須只依賴已發布產物，就能完成 validate、Connector 測試與映像建置。
- **FR-011**: 每支現有新模測試都必須在 `design.md` 的對照表中標明去處。
- **FR-012**: 相容性政策（版本號規則、合約變更的升版要求、支援的版本範圍）必須寫在 `docs/`。
- **FR-013**: 通用的部署腳本與 provisioning 指令必須以 deploy-kit 套件發布；客戶專屬的值（compose 名稱、connector 映像、Customer／Integration／TrustProfile／Tool 政策）一律由客戶 repo 的設定提供。
- **FR-014**: 搬遷後在 Demo 主機重跑 provisioning 檢查，結果必須是「無變更」（Tool 名稱、版本與政策沿用）。

### Key Entities

- **產品版本（Product Release）**：一個版本號，對應一組映像檔、npm 套件與 JSON Schema，以及 CHANGELOG。
- **客戶 repo（Customer Repo）**：一個客戶的全部串接資料，鎖定一個產品版本。
- **Tool 定義檔（Tool Definition File）**：名稱、版本、說明、schema 與 discovery metadata；登錄不等於授權。
- **Integration 進入點（Integration Entrypoint）**：客戶 Connector 映像中，依約定位置提供的註冊函式。

## Success Criteria

- **SC-001**: 核心 repo 經全 repo 檢查沒有客戶殘留（已凍結的 `specs/` 與標記為歷史紀錄的文件除外），`npm test` 全數通過。
- **SC-002**: 新模 repo 在沒有核心原始碼的乾淨環境中，只用 GitHub 帳號就能完成安裝、validate、測試與 Connector 映像建置。
- **SC-003**: 以搬遷後的映像部署到新模 Demo 主機，回歸題組（KPIStats 三個期間、追問、跨公司拒絕、權限不足）的結果與搬遷前一致。
- **SC-004**: 合成客戶的 Connector 只依賴已發布產物就能建置並啟動，證明第二個客戶不需要修改核心。
- **SC-005**: 每支原有新模測試在對照表中都有去處，沒有未說明就消失的驗證。

## Assumptions

- 每個客戶是一套獨立部署（獨立主機與資料庫），所以 Tool 名稱只需在單一部署內唯一，不加客戶前綴；現有新模 Tool 名稱不改。
- 核心 repo 目前在個人帳號下；產品套件與映像發布到公司 GitHub 組織 Ideaxpress（`@ideaxpress`、`ghcr.io/ideaxpress`），發布者為該組織的成員帳號。repo 日後可轉移到公司組織，已發布的套件不受影響。
- 前端 `@internal-ai-assistant/assistant-sdk` 的發布由 `internal-ai-assistant` repo 另外處理，新模前端暫時沿用 vendor 中的 tgz。
- 018 完成前，新模沒有 `assistant dev up` 可用；這段期間的本機驗證以 validate、Connector 測試與 Demo 主機回歸為主。

## Decisions

- 2026-11-30：採用「每個客戶一個獨立 repo」（做法 B）；發布到 GitHub Packages；串接工程師的本機環境目標是完整環境（018）；先搬新模，以真實客戶驗證這個模式。
- 2026-11-30：Tool 名稱不加客戶前綴；018 前新模沒有 `dev up`（皆已確認）。
- 2026-12-02：公司自行維護的系統，客戶設定放在該系統既有 repo 的 `assistant/` 子資料夾（新模：`idx-shinmone-scm-backend/assistant/`），不另開 repo；外部客戶仍用獨立的客戶 repo，兩者結構相同。新模後端 repo 的變更由使用者自行 commit。
- 2026-12-02：先發布 `1.0.0-rc.1`，以它完成新模 Demo 切換與回歸比對後，再發正式版 `1.0.0`。
- 2026-12-07：正式版 `1.0.0` 移出 017，延後到 Feature 018 與核心對話能力加強之後發布（CLI、deploy profile 與 Pack 格式定案後才宣告穩定）。
- 2026-12-02：發布位置改為公司 GitHub 組織 Ideaxpress，npm scope 由 `@internal-ai-assistant` 改為 `@ideaxpress`（GitHub Packages 的 scope 必須等於擁有者）；外部客戶以唯讀帳號或交付檔案（tarball、映像 tar）取得。
- 2026-11-30：IDX（IdeaXpress 宿主平台）的身份與權限投影屬於核心，不隨新模搬出；新模的 IDX credential provider 先留在新模 repo，出現第二個 IDX 客戶時再評估是否提升為共用套件。
