# 第一個唯讀客戶能力接入檢核表

請搭配[規格範本](./onboarding-spec-template.md)、[產物對照表](./customer-artifact-map.md)及[發布審查檢核表](./review-checklist.md)使用本流程檢核表。只有具備範圍明確的證據、負責人及審查日期時，才可勾選項目。標籤表示誰可以準備證據，不代表誰有權核准正式環境。完成文件絕不會建立執行期權限。

**標籤：** `AUTO_EXTRACTABLE` = 可擷取有來源依據的技術事實；`AI_ASSISTED` = 僅供草擬或比較；`HUMAN_REVIEW_REQUIRED` = 必須由負責人核准；`RUNTIME_PROVISIONING` = 使用既有的精確權威流程；`REAL_E2E_REQUIRED` = 經授權的真實客戶驗證。

1. **來源探索** — `AUTO_EXTRACTABLE`、`AI_ASSISTED`、`HUMAN_REVIEW_REQUIRED`
   - [ ] 記錄可用的 OpenAPI／正式契約、Backend 實作／DTO／測試、Frontend 使用方式／SDK、業務文件及訪談，並附上版本、負責人與衝突。Frontend 或 Backend *儲存庫*皆非必要條件；應依待確認的事實使用[來源層級](./customer-artifact-map.md#來源探索不強制同時具備-frontend--backend)。當需要佐證 UI 詞彙、實際使用方式／篩選條件、使用者概念或衝突時，才需檢查 Frontend。
   - [ ] 將缺少或互相衝突的技術證據，以及尚未釐清的業務語意標記為需要人工審查；不得僅憑名稱推斷含義。不得蒐集機密或原始客戶資料。
2. **業務語意審查** — `AI_ASSISTED`、`HUMAN_REVIEW_REQUIRED`
   - [ ] 取得對標籤、業務物件／含義、日期基準、期間與時區語意、公司／組織範圍、敏感度／揭露方式、權限及不支援邊界的核准。記錄審查者與日期；`AI_INFERRED` 不等於核准。
3. **能力定義** — `AI_ASSISTED`、`HUMAN_REVIEW_REQUIRED`、`RUNTIME_PROVISIONING`
   - [ ] 僅新增已核准、限定於該客戶範圍的 Capability Pack 定義與語意設定檔。客戶詞彙／範例應放在 pack，而非通用 Core。透過既有載入器及範圍驗證 pack。
4. **參數定義** — `AI_ASSISTED`、`HUMAN_REVIEW_REQUIRED`、`RUNTIME_PROVISIONING`
   - [ ] 定義必要／選用的標準參數、已核准的值／別名、無效／衝突／缺漏時的行為，以及可辨識但不可執行的值。若不需要參數，應明確記錄。絕不可默默替換期間。
5. **綁定** — `AI_ASSISTED`、`HUMAN_REVIEW_REQUIRED`、`RUNTIME_PROVISIONING`
   - [ ] 以封閉且經審查的限制／對應，將每組可執行參數組合綁定至啟用中的精確 Tool 版本。確認不存在備援路徑，也不會產生跨客戶候選項目。
6. **ToolDefinition** — `AUTO_EXTRACTABLE`、`HUMAN_REVIEW_REQUIRED`、`RUNTIME_PROVISIONING`
   - [ ] 參照或註冊由產品端擁有的全域精確 Tool 契約；檢查啟用／唯讀狀態、封閉的輸入／輸出 schema、副作用旗標、必要權限及結果政策。僅註冊 Tool 不會授予任何客戶執行權。
7. **CustomerToolPolicy** — `HUMAN_REVIEW_REQUIRED`、`RUNTIME_PROVISIONING`
   - [ ] 透過僅限操作人員使用的指令，為精確的 Customer 及 ToolDefinition 建立已啟用的政策。審查角色與附加 scope，依可信任身分驗證 Tool 權限，並證明政策不存在、停用或屬於其他客戶時會拒絕執行。絕不可使用萬用字元或合成 fixture 作為客戶權威來源。
8. **Connector manifest** — `AUTO_EXTRACTABLE`、`HUMAN_REVIEW_REQUIRED`、`RUNTIME_PROVISIONING`
   - [ ] 客戶端本地註冊會載入每個固定 operation。審查精確的 method／path／query、參數對應、回應 schema 與擷取方式、限制、錯誤行為、credential profile 及目的地政策。測試錯誤的資料形狀／大小寫；不得允許模型任意提供 URL、method 或業務篩選條件。
9. **客戶身分與範圍** — `HUMAN_REVIEW_REQUIRED`、`RUNTIME_PROVISIONING`
   - [ ] 驗證 Customer／integration／HostApp 紀錄、可接受的 actor／organization context、憑證歸屬及精確的部署綁定。確認權限來自可信任的准入機制，而非 Assistant 或 LLM。
10. **自動化測試** — `AI_ASSISTED`、`HUMAN_REVIEW_REQUIRED`
   - [ ] 執行 pack／schema、正向改寫語句、缺漏／無效／衝突／不支援、歧義、寫入型態、權限／其他客戶、精確 Tool／Connector 契約及垂直回歸測試。記錄範圍明確的結果，以及任何略過項目或既有失敗。
11. **真實端對端測試** — `HUMAN_REVIEW_REQUIRED`、`REAL_E2E_REQUIRED`
   - [ ] 由經授權的人員從客戶情境驗證每項已核准請求：語意值、精確 Tool／policy、Connector operation、真實上游請求／擷取、公司範圍內的回答，以及與業務系統的比對。驗證已部署 route 的大小寫及帳號權限，且不得在紀錄中放入憑證或原始資料。
12. **驗收結案** — `HUMAN_REVIEW_REQUIRED`
   - [ ] 記錄通過／失敗矩陣、範圍受限的證據摘要、非阻斷性 backlog、範圍、環境、審查者／日期（若已知），並另行記錄已部署的 commit 識別。不得只因執行期端對端測試通過，就把暫定來源參照稱為已確認。附上[發布審查檢核表](./review-checklist.md)；不得啟用尚未核准的下一項能力。

**強制停止條件：** 若一般接入需要加入客戶專屬的通用 Resolver／Tool／權限／Connector 分支、繞過 Gateway 或 Identity、變更 schema／公開契約，或建立第二套 registry，請提出架構審查。[新模驗收範例](../../customers/shinmone/docs/work-orders-count-acceptance.md)示範的是精確且範圍受限的 operation，並不表示可將其業務詞彙複製到其他客戶。
