# 可重複使用的客戶能力產物對照表

本文件是從第一個客戶的驗收經驗整理出的文件對照表，不是另一套 registry 或執行期 schema。它補充了[接入指南](./onboarding-guide.md)、[流程檢核表](./capability-onboarding-checklist.md)與[發布審查檢核表](./review-checklist.md)。第二個客戶通常只需提供範圍明確的產物及已核准的 provisioning；不需分叉通用 Core。

## 各層責任歸屬

| 層級 | 既有負責方／範例 | 新客戶需執行的工作 |
| --- | --- | --- |
| 通用／可重複使用 | 能力目錄、語意解析器、參數解析器、綁定引擎（`src/capabilities/`）；Tool Registry、CustomerToolPolicy 服務與權限預先檢查（`src/tools/`、`src/permissions/`）；Connector Runtime manifest 載入／執行；Gateway、已驗證身分／可信任情境、具依據的回答流程。 | 一般唯讀接入應原樣重複使用。若必須修改 Core、Gateway、Identity 或通用 Connector，應進行架構審查，而不是視為客戶設定。 |
| 產品端擁有的中央契約 | 精確的全域 ToolDefinition 註冊及輸出政策，例如 `scripts/seed.ts`。 | 參照既有的核准版本，或註冊已核准且範圍受限的 ToolDefinition。全域註冊**不會**授予任何客戶權限。 |
| 客戶範圍的中央設定 | Customer／integration／HostApp 紀錄；包含語意中繼資料、標準參數及精確 Capability → Tool 綁定的 Capability Pack；已啟用的 CustomerToolPolicy；adapter 綁定及 Connector 部署權威。 | 僅審查及建立新客戶範圍與精確版本。不得使用萬用政策或共享的跨客戶語意候選池。 |
| 客戶端本地 | 固定的 Connector operation manifest、上游 method／path／query 及回應擷取；integration 註冊、credential provider／profile、上游信任與目的地政策。 | 在客戶端本地責任範圍內部署已審查的 operation 與憑證設定。僅記錄參照，不得記錄機密值。 |
| 經人工審查的業務權威 | 標籤、物件、含義、日期基準與期間邊界、公司範圍、權限、敏感度／欄位揭露、不支援案例。 | 業務、技術、安全及維運負責人核准尚未釐清的含義與發布邊界；僅從來源擷取資訊不能視為核准。 |

客戶的業務詞彙、公司／供應商規則、上游 API 路徑與回應欄位，都應保留在客戶資料夾的產物、特定 Tool 中繼資料、測試或接入證據內。不得將它們變成通用產品判斷規則。

## 檔案位置

客戶產物放在客戶 repo 的客戶資料夾（結構見 repo 根目錄 `AGENTS.md`，完整範例見 `examples/customer-company-x/`），以 `assistant validate` 檢查格式：

| 產物 | 客戶資料夾中的位置 |
| --- | --- |
| ToolDefinition | `tools/<name>/<version>.json` |
| Customer／Integration／HostApp、CustomerToolPolicy | `provision/<environment>.json`（部署時由 `deploy.sh provision` 寫入資料庫） |
| Capability Pack（語意、參數、綁定） | `capability-packs/<packId>/<version>.json` |
| ConnectorManifest 與 Connector 程式 | `connector/`（以 `@ideaxpress/connector-sdk` 撰寫） |
| DeploymentBinding 中客戶專屬的值 | `deploy/<environment>/deploy-profile.json` |
| AssistantExperienceConfig | `assistant-experience/<version>.json` |
| 公司範圍規則 | `query-scope/`；在 deploy profile 的 `core.queryScopePolicies` 列出要啟用的檔案，本機與部署環境才會載入 |
| 對話設定（期間比較、欄位顯示名稱、Tool 升版） | 見[對話設定指南](./conversation-config.md) |
| 來源清單、語意目錄、Human Review、驗收紀錄 | `docs/` |

## 第一個唯讀能力的最小產物集合

`Required` 表示執行前必須具備該資訊或權威；可參照已註冊產物，不一定要建立新檔案。`Conditional` 表示僅在客戶整合需要新實作或來源時才需要。

| 產物 | 必要性 | 負責方與審查方式 |
| --- | --- | --- |
| CustomerProfile：精確的 Customer、integration、HostApp、locale、負責人及來源清單 | Required | 中央客戶範圍；由人工審查身分與責任歸屬。 |
| BusinessVocabulary，以及已核准的語意、日期／範圍／揭露規則 | Required | 客戶範圍；經人工審查並附來源證據。 |
| CapabilityDefinition 與語意設定檔 | Required | 中央客戶 Capability Pack；由人工審查含義，再交由既有載入器驗證。 |
| CapabilityParameters 及支援的標準值／別名 | 有參數時為 Required；否則明確記錄無參數 | 中央 pack；由人工審查語意及不支援的值。 |
| 綁定至精確 Tool 版本的 CapabilityBinding | Tool-backed 能力為 Required | 中央客戶範圍；審查封閉的限制／對應。 |
| ToolDefinition 參照，或新核准的全域精確契約 | Required | 產品端擁有的中央 Tool Registry；必須啟用、唯讀且 schema 相容。這不是授予客戶權限。 |
| CustomerToolPolicy、角色／scope 及 Tool 權限需求 | Required | 中央客戶範圍的執行期 provisioning；由安全／權限負責人核准。 |
| 包含固定 operation、回應驗證／擷取的 ConnectorManifest | Connector-backed Tool 為 Required | 客戶端本地；執行技術審查及契約測試。 |
| CredentialConfiguration 參照／profile 及生命週期負責人 | 已驗證的上游為 Required；文件不得含機密 | 客戶端本地；由安全及維運審查。新的 provider 實作為 Conditional。 |
| DeploymentBinding：精確的 adapter operation、Connector 部署、目的地／可信任情境 | 遠端 Connector 執行為 Required | 中央部署權威加上客戶端本地註冊；由維運審查。 |
| AssistantExperienceConfig（客戶資料夾的 `assistant-experience/<version>.json`）：問候語、Quick Replies、追問 | Optional；未提供時使用 Core 問候語且不提供選項 | 客戶範圍的中央設定；文字與選項須經人工審查（`HUMAN_VERIFIED`），provisioning CLI 會依 Active Pack 驗證宣告的能力。請參閱 [Feature 013 架構](../architecture/assistant-conversation-experience.md)。 |
| SemanticEvalSet，以及負向／隔離／權限／manifest 測試 | Required | 客戶專屬測試；審查預期結果。 |
| AcceptanceRecord，包含真實端對端證據及已知限制 | 驗收前為 Required | 經人工審查的結案紀錄；絕不可從執行期成功推斷已部署的 commit。 |
| Frontend 原始碼、Backend 原始碼、OpenAPI、SDK、文件或訪談 | 條件式來源，不強制成對提供儲存庫 | 針對每項事實使用最有力的可用證據；未釐清的語意交由人工審查。 |

## 來源探索：不強制同時具備 Frontend + Backend

`FRONTEND_REPO_ALWAYS_REQUIRED=NO` 且 `BACKEND_REPO_ALWAYS_REQUIRED=NO`。針對特定主張，應優先採用以下證據並記錄版本與衝突；這些層級僅用於引導探索，不能據此推翻人工審查：

1. 第 1 層：OpenAPI、正式 API 契約或具權威性的 Backend 原始碼。
2. 第 2 層：Backend 實作、DTO 及測試。
3. 第 3 層：Frontend 使用方式、UI 詞彙及 SDK——需要佐證術語、實際使用方式、篩選條件、使用者可見概念或來源衝突時才檢查。
4. 第 4 層：業務文件及操作人員訪談。
5. 第 5 層：由人工審查解決尚未釐清的業務語意及驗收決策。

正式 API 契約可能足以在不提供任一儲存庫的情況下確認技術形狀。任何單一層級都不能讓欄位名稱成為已核准的業務含義。若缺少可靠技術證據或來源互相衝突，請將主張標記為尚未釐清，並停止提升其狀態。

## `GENERIC_CORE_NO_POLLUTION_RULES`

- 通用 Core 不得依 Customer ID 分支選擇業務行為。
- 通用 Resolver 不得寫死客戶詞彙、範例語句或客戶專屬日期解析器。
- 通用 Tool 引擎不得知道客戶 endpoint、route、原始回應欄位或任意 HTTP 行為。
- 通用權限邏輯不得寫死客戶業務角色，或繞過精確的 CustomerToolPolicy 與已驗證身分。
- 通用 Connector Runtime 不得包含客戶 API schema、回應推斷、憑證值或公司篩選規則；其 manifest 引擎可以驗證已宣告的客戶端本地契約。
- LLM 輸出、使用者輸入及接入文件絕不會成為 Tool、權限、身分、Connector 或部署權威。

## 第二個客戶評估

對於符合既有精確 Tool／Connector 契約的一般、已核准唯讀業務能力，`SECOND_CUSTOMER_READINESS=CONDITIONAL`。工作內容為新增 Customer／integration 設定、已核准詞彙與 Capability Pack、精確 ToolDefinition 註冊或參照、CustomerToolPolicy、Connector 對應／憑證設定、範圍明確的測試及人工端對端驗收。該契約預期不需修改通用 resolver、Feature 011 權威、Gateway 或通用 Connector 引擎。目前的 `HEAD` 仍在 `ConnectorsModule` 中註冊 Mock adapter；移除它們及擴充合成的第二客戶驗收測試尚未提交，需要另行驗證。若特定客戶需要新的安全或執行原語，請停止並提出個別架構審查，不得加入客戶專屬分支。此條件式評估僅為架構指引，不代表自動核准任何未來客戶或能力。
