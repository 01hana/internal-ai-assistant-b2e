# 客戶 AI 助理接入指南

## 目的

本指南說明接入新客戶時，如何使用 [`onboarding-spec-template.md`](./onboarding-spec-template.md)。這是一套文件流程，並不授權變更執行期、部署設定、註冊 Tool、啟用 Capability Pack 或呼叫客戶 API。

接入第一項唯讀業務能力時，請依 [`capability-onboarding-checklist.md`](./capability-onboarding-checklist.md) 執行工作順序，並以 [`customer-artifact-map.md`](./customer-artifact-map.md) 確認產物責任歸屬。[`review-checklist.md`](./review-checklist.md) 仍是發布審查關卡；各客戶的驗收紀錄放在該客戶資料夾的 `docs/`，只是範圍受限的單一客戶範例，不是業務規則範本。

每份接入紀錄只處理一個客戶及一個已審查的 integration 範圍。從探索到驗收都必須保留來源證據及審查狀態。

## 狀態與提升規則

僅使用範本定義的封閉狀態：`AUTO_EXTRACTED`、`AI_INFERRED`、`HUMAN_VERIFIED`、`NEEDS_HUMAN_REVIEW`、`UNSUPPORTED` 及 `DEPRECATED`。

技術事實可從可靠來源自動擷取。業務含義可草擬為 `AI_INFERRED`，但只有 `HUMAN_VERIFIED` 的語意能進入正式環境的能力設計。已驗證的陳述仍僅適用於其所記錄的來源、範圍、負責人及審查日期。

## 步驟 1 — 蒐集可用來源

盤點 OpenAPI／Swagger、Backend 原始碼、Frontend API client、SDK、Postman Collection、整合測試及既有文件。記錄版本、commit、位置、負責人、擷取日期、存取限制及已知缺口。將人工訪談列為明確來源，不得只留下未註明出處的筆記。

Frontend 儲存庫與 Backend 儲存庫都不是通用必要條件。確認技術形狀時，優先使用正式 API 契約或具權威性的 Backend 原始碼；需要時再使用 Backend 實作／DTO／測試。當 UI 詞彙、實際使用方式、實際篩選條件、使用者可見概念或來源衝突需要證據時，才檢查 Frontend 使用方式。尚未釐清的語意由業務文件／訪談及人工審查決定。請參閱[來源層級](./customer-artifact-map.md#來源探索不強制同時具備-frontend--backend)。

不得蒐集機密，也不得將真實客戶資料複製到接入紀錄。若來源說法不一致，請保留雙方主張；當衝突影響語意、安全、對應或啟用時，建立阻斷性的人工審查問題。

## 步驟 2 — 建立技術清單

使用 Codex 或已核准工具擷取 operation、method、path、請求形狀、回應形狀、錯誤行為及驗證需求。將直接觀察結果標記為 `AUTO_EXTRACTED`，並把每個項目連結至精確來源證據。

自動化工具可以辨識欄位型別及位置，但不得根據 `status`、`count` 或 `value` 等名稱推斷業務含義。未知的 `businessMeaning` 值應維持 null，並標記為 `NEEDS_HUMAN_REVIEW`。

## 步驟 3 — 建立業務語意候選項目

根據可用證據草擬候選概念、詞彙、能力、參數、輸出含義及範例。所有由機器提出的業務含義一律標記為 `AI_INFERRED`。設計應保持領域中立：描述客戶實際使用的名稱及含義，不強制套用標準產業分類。

使用者可見的業務能力必須與任何 API endpoint 分開定義。助理可辨識的值，也必須與已核准綁定可執行的值分開定義。

## 步驟 4 — 揭露不確定性

將缺漏、薄弱、有歧義、過時或互相衝突的主張標記為 `NEEDS_HUMAN_REVIEW`。新增具體的人工審查問題，列出來源、主題、原因、是否阻斷及負責人。不得用慣例、鄰近 endpoint 行為、其他客戶的語意或 AI 猜測補足缺口。

## 步驟 5 — 進行人工審查

技術負責人驗證來源解讀、API 行為、對應及操作限制。業務負責人驗證概念、術語、能力邊界、參數、衡量方式、時間語意及輸出含義。安全／權限負責人驗證敏感度、最小化、角色、scope、policy、憑證歸屬及客戶隔離。

記錄審查者與日期。明確解決衝突；不得只因所有問題都討論過，就提升項目狀態。

## 步驟 6 — 僅提升已驗證的語意

只有 `HUMAN_VERIFIED` 的業務語意才能提升至正式環境能力設計。`AUTO_EXTRACTED` 的技術事實仍須通過適當的執行期契約與部署審查。`AI_INFERRED` 與 `NEEDS_HUMAN_REVIEW` 內容可保留在工作紀錄中，但不得成為正式環境權威。

## 步驟 7 — 選擇正確處理路徑

在不變更既有路由權威的前提下，將每個已驗證的使用者需求分類：

| 處理路徑 | 適用情境 | 邊界 |
| --- | --- | --- |
| Tool | 支援的標準業務操作需要經核准後執行。 | 必須使用既有已註冊 Tool，並通過所有現有 policy、權限、projection 及證據檢查。 |
| RAG／知識 | 答案來自已授權的 SOP、手冊、政策、FAQ、程序或文件。 | 必須使用既有按 Customer／organization／permission 篩選的檢索及證據路徑。 |
| Meta／Help | 使用者詢問目前範圍內的助理能做什麼或該如何提問。 | 使用目前啟用、可探索且已授權的中繼資料；不得呼叫客戶業務 API。 |
| Conversation | 請求依賴目前範圍內且相容的追問情境。 | 對話只提供情境，絕不是身分、權限、Tool 或證據權威。 |
| Clarification | 必要含義缺漏、無效、衝突、有歧義或不受支援。 | 提出範圍明確的問題，或回傳權威的型別化結果；不得執行任何操作。 |

不得為了容納某個處理路徑而建立第二套 Tool registry、RAG stack、agent loop、備援 operation 或由模型選擇的 URL／API path。

## 步驟 8 — 設計能力、綁定及 Connector 對應

先定義由客戶擁有的能力與語意設定檔，再定義中央客戶範圍的綁定，連接至既有已註冊、已核准且 schema 相容的標準 Tool 契約。每個已提供的標準參數都必須透過封閉對應或經審查的語意限制加以處理。

Tool 定義要為輸出欄位寫上使用者看得懂的名稱，Capability Pack 要宣告期間比較，並啟用公司範圍規則，見[對話設定指南](./conversation-config.md)。

另外記錄客戶端本地的固定 operation 對應、回應驗證／擷取／正規化、限制、安全錯誤及 credential provider 歸屬。原生憑證、更新與撤銷仍屬客戶端本地責任。中央 Assistant 絕不儲存這些資料。接入紀錄不得包含機密值或有效的 `connectorContextRef`。

## 步驟 9 — 建立語意評估資料集

每項能力都要涵蓋多種正向改寫語句，以及負向、有歧義、缺少參數、不支援參數及追問案例。包含預期 intent、capability、標準參數，以及執行／釐清／無法使用的結果。加入跨客戶碰撞／隔離案例，但不得具體化共享的跨客戶候選池。

驗收不能只依賴一句特殊語句。未核准執行的情況必須證明不會產生非預期 Tool call，也不會向客戶發出業務請求。

## 步驟 10 — 執行端對端驗收

驗證完整的已核准路徑及其失敗即關閉替代路徑：

1. 已驗證的請求範圍只選擇預期的 Customer／integration／HostApp。
2. 範圍內語意解析出預期的 capability 與標準參數。
3. 綁定查詢維持在同一個已驗證範圍，並參照精確 Tool 版本。
4. 既有 Tool Registry、CustomerToolPolicy、輸入 schema、風險、權限及核准控制仍然適用。
5. 固定的上游對應及原生憑證只能由客戶端本地 Connector Runtime 管理。
6. 回傳資料透過既有權威機制完成驗證、限制、最小化、投影及提供證據。
7. 負向、有歧義、缺漏、不支援、未授權、過時及跨客戶案例皆以失敗即關閉處理。
8. 探索／說明輸出不得揭露內部 Tool key、endpoint、憑證、拓撲或權限實作。
9. 語意評估資料集在 Core 中沒有客戶專屬分支的情況下通過。
10. 人工負責人核准正式環境啟用，並另行記錄證據／日期。

使用 [`review-checklist.md`](./review-checklist.md) 作為發布關卡。建立或完成接入文件本身不會啟用正式環境。

## 來源可用性不決定審查投入程度

具備 OpenAPI 並不代表可以省略人工審查：API schema 可以確認技術結構，但可能省略或錯誤描述業務語意、敏感度、授權、彙總或生命週期含義。

缺少 OpenAPI 也不表示必須完全人工盤點。Backend 原始碼、Frontend client、SDK、Postman Collection、測試及既有文件仍可建立有來源依據的技術事實；其業務解讀必須遵循相同的證據與人工驗證關卡。

## 停止條件

若接入需要變更 Feature 008–012 權威、`GroundedContextBundleV1`、公開 HTTP／SSE 契約、Gateway、Identity Bridge、Connector 綁定生命週期、Prisma schema、Customer Tool policy **模型**（有別於為已核准精確 Customer policy 執行 provisioning），或權限模型，應停留在文件階段並要求人工審查。若看似需要新的 agent loop、長期記憶、Tool registry、RAG stack、LLM Tool 權威或任意 URL／API 執行，也應停止。

未來若要將此資訊模型轉換為執行期載入器 schema、自動 Capability Pack 產生器、Tool／Connector 變更或客戶正式環境設定，均屬另一項工作，必須經過明確人工審查。
