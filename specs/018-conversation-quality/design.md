# Design: Feature 018 — Conversation Quality

**Spec**: [`spec.md`](./spec.md)

## 現況（2026-12-08，`7d14261`）

一則訊息的流程：`RuleBasedQueryUnderstandingPipeline.understand()`（`src/query-understanding/rule-based-query-understanding.pipeline.ts`）
→ 規則式比對 `CapabilityResolutionService`，或在 `ASSISTANT_LLM_TOOL_SELECTION_ENABLED=true` 時改用 `LlmToolSelectionService.select()`
→ `NoAnswerGateService.evaluatePreRuntime()` 決定是否先拒答或澄清
→ 執行 Tool → `GenerationContextProjectorService` 把 Tool 結果投影成證據 → `GroundedGenerationPromptService` 產生回答 → `GroundedAnswerFinalizerService`。

與五類問題相關的現況：

| 問題 | 原因 |
| --- | --- |
| 1 其他對象 | LLM 選 Tool 的指示沒有「對象範圍」的概念，只要主題相符就選 Tool。query-scope（`src/query-scope/`）只看客戶提供的詞彙，且本機與 deploy-kit 都沒有載入它，客戶只能手動掛載檔案並設定環境變數。專有名稱（公司名稱）不在任何詞彙表中。 |
| 2 沒有合適的 Tool | `explicitTimeRangeMatches()` 只在 `parseTimeRanges()` 辨識出期間時才檢查；「下週」「這幾天」「昨天」沒有被辨識，因此不會擋。LLM 的指示沒有要求輸出必須能直接回答問題，容易選主題最接近的 Tool。 |
| 3 比較題 | 出現兩個期間時，`explicitTimeRangeMatches()` 一律拒絕（`MULTIPLE_EXPLICIT_TIME_RANGES`），回覆「目前無法安全選擇查詢工具」。r8 是 `DEPENDENT_FOLLOW_UP`（`呢`）在沒有上一題時觸發 `mustClarifyFollowUp`。 |
| 4 內部用語 | Projector 交給 LLM 的 facts 保留原始欄位名稱與代碼值；`fieldMetadata` 沒有代碼值的中文名稱；日期是上游的 ISO 字串。 |
| 5 籠統訊息 | 固定字串散在 `answer-decision.service.ts`、`no-answer-gate.service.ts`、pipeline 的 `capabilityClarification`／`followUpClarification`。 |
| 不確定性 | 本機 `.env` 與 deploy-kit compose 都已開啟 LLM 選 Tool（程式預設與 `.env.example` 仍是 `false`）。上述可由規則判斷的部分目前都交給 LLM。 |

## D1 驗收：`.local-eval` 與重複執行

- `.local-eval` 與客戶 repo 的題組都不進版控（見各自的 `.git/info/exclude`）。018 的任務會修改它們，但 commit 只含核心 repo 的版控檔案。
- 新增 `--repeat N`：每題執行 N 次，任一次失敗即判定失敗；報告列出「結果不一致」的題目（outcome 或 Tool 不同）。baseline 記錄每題 N 次的結果。
- 每一批修正後執行 `node .local-eval/eval.mjs --target local --repeat 3`，與客戶題組的 baseline 比對。題目從「已知問題」轉為通過時，把題目的 `knownGap` 拿掉，再存新的 baseline。

## D2 對象範圍（問題 1）

兩層，任一層判定越界就不執行 Tool：

1. **規則層（確定性）**：query-scope 規則（`CURRENT_COMPANY_ONLY`）在 LLM 選擇前執行。設定方式改為由客戶設定提供：
   - deploy profile 的 `core` 新增選填 `queryScopePolicies: [{ file, source }]`，格式與 `capabilityPacks` 相同。本機的 `local:start` 也讀同一份 deploy profile，所以不另外在 `assistant.config.json` 設定。
   - 本機：`generate-local-authority.mjs` 依 profile 寫入 `ASSISTANT_QUERY_SCOPE_POLICY_PATHS_JSON`；`local:start` 把這些檔案列入 Core 的設定輸入，檔案改變時重新啟動 Core。
   - 部署：`prepare-delivery` 把規則檔放進交付目錄的 `packs/`，與 Active Pack 共用主機的 `DEMO_CAPABILITY_PACK_DIR`（已唯讀掛進 Core），compose 不需修改；`host-config.sh` 產生環境變數；`deploy.sh preflight` 檢查 `core.env` 與已上傳的檔案。既有主機的 `core.env` 沒有這一行時，preflight 會提示補上。
   - `assistant validate` 新增環境交叉檢查：來源存在且有效、檔名不與 Active Pack 重複、`applyTo` 的 context 與 profile 相同且指向 Active Pack 中啟用的 binding、不同檔案的套用對象不重複。
2. **LLM 層**：LLM 選 Tool 的 JSON 回覆新增必填欄位 `subjectScope`：
   - `current`：問題的對象是登入者自己的公司（含沒有指名對象）。
   - `other`：指名了其他公司、廠商、客戶、部門或個人。
   - `unclear`：提到的對象無法判斷是否屬於登入公司。
   - `decision: "select"` 時 `subjectScope` 必須是 `current`，否則伺服器改判為 `OTHER_SUBJECT` 或 `UNCLEAR_SUBJECT`，不執行 Tool。
   - LLM 也可直接回 `{"decision":"out_of_scope","subjectScope":"other"|"unclear"}`。`none`、`clarify`、`capability_discovery` 也可以帶 `subjectScope`：`other`／`unclear` 視同 `out_of_scope`，`current` 忽略。`select` 缺少 `subjectScope` 或任何值不合法的回覆視為格式錯誤（fail closed）；格式錯誤時 audit 只記錄回覆的欄位名稱（`modelOutputKeys`），不記錄內容。
- 以往來對象作為查詢條件（例如依廠商篩選）需要中文名稱類參數，不在 018 範圍；屆時再讓 Capability 宣告哪個參數代表對象。
- 選擇結果的原因碼 `LLM_OUT_OF_SCOPE_SUBJECT`：規劃為 `no_answer`，`noAnswerReason` 為 `unsupported_scope`；`LLM_UNCLEAR_SUBJECT`：`clarification_required`。兩者都在執行 Tool 前結束，audit（`llm_tool_selection_completed`）記錄 `subjectScope`。訊息在 D6 統一改寫。
- 追問：`previous` 只提供主題與參數，不提供對象；LLM 對追問句一樣要判斷 `subjectScope`。
- 對象原文：LLM 同時回傳 `subjectText`（問題中指名對象的原文，沒有則為空字串）。伺服器檢查：原文確實出現在問題中、不是「我們、本公司、我方」等自稱、也不是期間詞時，即使 LLM 判為 `current` 也改為 `unclear`（要求澄清）。原文不在問題中時忽略，不採信。audit 只記錄 `subjectNamed`，不記錄原文。這讓專有名稱（公司名）的判斷不只依賴模型的分類。

## D3 沒有合適的 Tool（問題 2）

- `time-range.parser.ts` 新增「可辨識但不一定提供」的期間：`yesterday`、`tomorrow`、`last_week`、`next_week`、`last_month`、`next_month`、`recent_days`（這幾天、最近、近期）。這些期間只用來判斷，不改變現有 `today`／`this_week`／`this_month` 的解析結果。
- 選擇前檢查（伺服器）：問題辨識出期間時，至少要有一個可用 Capability 的期間參數包含它（考慮 D4 的比較宣告），否則直接回 `UNSUPPORTED_PERIOD`（`no_answer`），不呼叫 LLM。
- 選擇後檢查：沿用 `explicitTimeRangeMatches()`，並納入新期間。
- LLM 指示新增：不要選只是相關、但無法回答問題的 Tool（例如問哪些項目，Tool 只有總數），並說明指標的簡稱或同義詞視為同一指標。第 3 輪曾改為「輸出必須是同一個資料、項目與期間」，造成同一題被過度拒答（6 次中 2 次），第 4 輪放寬；清單、期間、單號三類以確定性規則處理，不依賴這條指示。
- 指名單筆資料：問題含有單號類識別碼（英文字母後接至少兩位數字，例如 `OS123`、`PO-001`），而 Capability 沒有可接收識別碼的參數（`bounded_string`）時，該 Tool 只會給出整體統計，不能代答。所有可用 Capability 都沒有這類參數時，選擇前就回 `UNSUPPORTED_RECORD`，不呼叫模型；模型選了沒有這類參數的 Tool 時，選擇後同樣拒絕。兩者的結果碼都是 `LLM_NO_MATCH`。
- 清單類問題：問題問「哪些」「哪幾」「列出」「清單」「明細」，而 Tool 的輸出 schema 沒有任何陣列（只有總數）時，該 Tool 不能代答。所有可用 Tool 都沒有陣列時，選擇前回 `UNSUPPORTED_LIST`，不呼叫模型；模型選了這種 Tool 時，選擇後同樣拒絕。結果碼為 `LLM_NO_MATCH`。
- `LLM_NO_MATCH` 的訊息改為 D6 的格式（說明查不到，列出可查詢的資料）。

## D4 比較題（問題 3）

- Capability Pack v1 的 enum 參數值新增選填欄位 `comparesWith`：例如 `{"value": "this_week", "comparesWith": "last_week"}`，表示該期間的 Tool 輸出已包含與上一期的比較。parser 驗證 `comparesWith` 必須是 D3 的期間代碼。
- `explicitTimeRangeMatches()`：問題的期間恰為 `{X, comparesWith(X)}` 時，允許選擇 `X`。D3 的選擇前檢查同樣適用。
- 出現兩個期間但沒有宣告比較：維持拒絕，原因碼改為 `UNSUPPORTED_COMPARISON`，訊息建議分開問。
- r8：`DEPENDENT_FOLLOW_UP` 只在有上一題（`priorCapabilityFrames` 非空）時才能造成 `mustClarifyFollowUp`；沒有上一題時照一般問題處理。
- 客戶只有在確認 Tool 的比較期確實是上一期時才宣告 `comparesWith`。

## D5 一般用語（問題 4）

- Tool 定義的輸出 schema 屬性可宣告顯示資訊（`x-` 開頭，與既有的 `x-unit`、`x-period` 相同）：
  - `x-label`：欄位中文名稱（1–48 字）；沒有時用 `description`。
  - `x-value-labels`：enum 值的中文（例如 `{"up": "上升"}`），鍵必須是該欄位 enum 的值。
  - `x-format`：`datetime`、`date`、`ratio`（0.8 → 80%）。
  - 規則集中在 `src/tools/tool-field-display.ts`（純函式），結果投影、生成提示、回答串流與 `assistant validate`（`TOOL_DISPLAY_INVALID`）共用。舊定義沒有這些欄位也能使用（SC-005）。
- 結果投影：`fieldMetadata` 新增 `labels`（每個路徑段一個，沒有則為空字串）、`valueLabels`、`format`，清單欄位另有 `itemLabels`；evidence normalizer 驗證這些欄位。生成情境的安全檢查改為逐欄位檢查 metadata（整體檢查的項目上限 100 會被整份儀表板的名稱超過），總大小仍受限制。生成情境的 Tool 證據上限由 3 KiB 改為 8 KiB（六項指標的儀表板加上顯示名稱約 5 KiB），整體 16 KiB 不變。
- 生成提示：Tool 證據不再以 JSON 與 `FIELD_METADATA` 呈現，改為每欄一行「名稱：值 單位（期間）」；值依序套用 `valueLabels`、`format`，ISO 時間一律轉為台北時間，null 顯示「未提供」，清單項目以 `itemLabels` 呈現。兩個欄位名稱相同時附上路徑。指示加上「不要寫出英文欄位名稱、代碼或程式用語」。
- 回答串流：`GroundedCitationStreamRenderer` 把證據中的欄位名稱、點分路徑、已標示的 enum 值與 ISO 時間換成中文與台北時間（整字比對、長者優先）。串流時，結尾還可能接成已知名稱的英文字或可能接成時間的數字，要等到下一個字元才送出，確保已送出的文字不會被改寫。
- 第 1 版計畫中「無法取代時改為錯誤訊息」不實作：證據已改用中文名稱，模型很少再看到英文欄位名；沒有宣告名稱的欄位本來就只能保留原名，擋下整個回答對使用者沒有幫助。

### D5 附帶：Tool 版本升級

- provisioning（`packages/deploy-kit/provision/provision-plan.mjs`，本機與部署共用）原本把資料庫中同名 Tool 不在 bundle 的任何版本視為衝突，Tool 因此無法升版。改為：bundle 含同名 Tool 的較高版本（semver）時，舊版本為「已被取代」，不寫入、不停用、不算衝突；降版或沒有對應版本仍是衝突。

## D6 澄清與拒答訊息（問題 5）

- `src/assistant/answer/assistant-guidance.ts`（純函式）集中每個原因的第一句（`GUIDANCE_REASONS`）與組字規則（`guidanceText`）：原因，空一行，「目前可以查詢：」，每個可用能力一行「・名稱（期間）」。可用能力取自 `LlmToolSelectionService.describeAvailable()`（已依 Customer、政策與權限過濾，與選 Tool 相同的來源）；沒有任何能力時改說「請向系統管理者申請權限」。
- `AssistantMessageService` 在執行 Tool 前結束的三個地方使用它，並附上 assistant-experience 的 Quick Reply 作為 `final.suggestions`：
  - 公司範圍規則拒絕或要求澄清（`QUERY_SCOPE_DENY`／`QUERY_SCOPE_CLARIFY`，取代原本「無法驗證所指定範圍的查詢權限」等）。
  - 選 Tool 的拒答（`NoAnswerGateService` 改用 `GUIDANCE_REASONS`）。
  - 澄清：頁面選取類（缺少頁面對象、多筆、指稱不明、對象衝突）維持原句與不附建議；其他澄清都附上可查詢的資料與 Quick Reply（Feature 013 原本「澄清不附建議」的行為因此改變，follow-up 建議仍只在回答成功後出現）。
- 單號與清單類拒答改用自己的結果碼 `LLM_UNSUPPORTED_RECORD`、`LLM_UNSUPPORTED_LIST`（原為 `LLM_NO_MATCH`），訊息才能說清楚原因；兩者與 `LLM_NO_MATCH` 一樣列入「未支援問題」審閱。
- 生成指示另加「直接說明結果，不要提到『證據』，也不要用引號或『／』照抄資料名稱」。
- 執行 Tool 之後的拒答（工具失敗、證據不足、衝突）維持原訊息，不在 018 範圍。

## D7 一致性（不確定性）

- 程式預設 `ASSISTANT_LLM_TOOL_SELECTION_ENABLED=true`，`.env.example` 同步（FR-008）。
- D2 規則層、D3 期間檢查、D4 比較、D10 必要條件都在伺服器以確定性規則處理；LLM 只負責「主題對應哪個 Tool」與「對象範圍」。
- `temperature`：目前使用的 GPT-5 系列推理模型不支援，不實作。一致性依靠上述確定性規則，並以 D1 的重複執行評估。
- 驗收看 SC-002 的一致率。

## D8 列表摘要（Phase B，FR-009）

- Connector manifest 的 read operation `response` 新增選填 `listSummary`：
  ```json
  { "itemsPointer": "/data", "maxItems": 20, "fields": ["recordNo", "status", "dueDate"],
    "groupCounts": ["status"], "sortBy": { "field": "dueDate", "order": "asc" } }
  ```
- 需要 `FULL_CLOSED_SCHEMA_V1`、`extraction` 為空、不與 `structuredOutputSchema` 併用。Connector Runtime 在上游回應通過完整 schema 驗證後摘要，輸出 `{ totalCount, truncated, items, countsBy<欄位> }`（`listSummaryOutputSchema` 由 manifest 推導）。統計放在頂層 `countsBy<欄位>`，因為 Tool Result Policy 的深度上限是 4。
- 摘要型 operation 的陣列與 `limits.maxItems` 可到 1,000（B2 起放寬為所有陣列：其他清單不會離開 Connector；一個回應有多個清單時，為每個清單各寫一個 operation）；位元組上限放寬為 1 MiB（`summarizedUpstreamResponseBytes`，B2 依第一個客戶的資料量決定；沒有 `listSummary` 的 operation 仍是 256 KiB）。超過時 fail closed，新錯誤碼 `CONNECTOR_RESPONSE_TOO_LARGE`（Core 回覆「請縮小範圍」）。
- 上游分頁（2026-12-10 補充）：Connector 每次只送一個請求，不自動抓多頁。選填 `totalPointer` 指向上游回傳的總筆數（整數、不可為 null、不能在清單內）；總數大於收到的筆數時回 `CONNECTOR_RESPONSE_TOO_LARGE`，小於時回 `CONNECTOR_RESPONSE_INVALID`。自動抓多頁等有客戶需要時再設計。
- `maxItems` 上限 20；`fields`、`groupCounts`、`sortBy.field` 必須是項目 schema 的純量欄位；ClosedJsonSchemaV1 沒有 enum，所以 `groupCounts` 改為限制最多 20 種值（超過時 fail closed），且不能用小數欄位。
- 清單項目欄位的 `x-value-labels`、`x-format` 也套用到回答（`itemFields`）；生成提示中清單每筆一行。
- LLM 選 Tool 的提示上限由 12 KiB 調為 32 KiB（`MAX_PROMPT_BYTES`）：第一個客戶的 10 支 Tool 約 18 KiB，超過時在呼叫模型前就失敗（`INPUT_LIMIT`），所有題目都會回「無法判斷要查詢哪一項資料」。
- 生成情境的安全檢查（`ConversationSourceGuard`）累計陣列元素與物件欄位，對話文字的上限是 100；Tool 證據改用 400（B2：10 筆 × 12 欄位就是 130）。Tool 證據的大小仍由 Result Policy 與 8 KiB 的證據上限控制，深度、欄位數、禁止的欄位名稱等檢查不變。實際能列幾筆取決於 8 KiB：第一個客戶的工單清單（12 個欄位）列 8 筆。
- `assistant validate` 檢查 Tool 定義的輸出欄位都在摘要中（`TOOL_OUTPUT_NOT_IN_SUMMARY`）。
- 放在 `connector-runtime-contract` 與 Connector Runtime，屬於新增功能（minor 版本）。

## D9 日期區間參數（Phase B，FR-010）

- 實作時改為 enum 參數加上 `dateRange: true`（而非新的參數型別）：值是日曆期間代碼（`DATE_RANGE_PERIODS`），沿用 enum 的別名，規則式比對、Quick Reply 與「目前可以查詢」的期間名稱不需另外處理。
- 日期由 binding 的新對應 `DATE_RANGE`（`parameterName`、`bound: start | end`）填入 Tool 參數，取代原設計的 `argumentNames`：Tool 參數的對應本來就由 binding 負責。
- 伺服器以 Asia/Taipei、一週從週一開始計算完整期間的日期（`YYYY-MM-DD`，`dateRangeBounds`）。`DATE_RANGE` 可選 `format: datetime`，送出當天的第一秒與最後一秒（`+08:00`，迄日不帶毫秒以免 SQL Server 進位到隔天）；B2 發現第一個客戶的後端把 `YYYY-MM-DD` 當成 UTC 午夜而少算第一天。
- 一個 Capability 可以有多個 `dateRange` 參數；期間檢查只要求其中一個參數提供該期間。不支援 `recent_days`、`last_three_months` 這類沒有明確邊界的期間。
- LLM 選 Tool 時，模型看不到 `DATE_RANGE` 填入的參數，也不能填；伺服器補上日期後再驗證 input schema 與 binding。期間檢查（D3）同樣適用於 `dateRange` 參數。
- B2 eval 後的調整（LLM 選 Tool）：
  - binding 的所有 Tool 參數都由伺服器填寫；模型把識別值寫在 Tool 參數（binding 由標準參數對應的欄位）時，視為該標準參數，仍須通過宣告值與「出現在問題中」的檢查。
  - 問「有哪些」時，只提供會回傳清單的 Tool 給模型。
  - 問題指定日曆期間（今天以外）而選到的 Capability 沒有期間參數時，回 `UNSUPPORTED_PERIOD`，不以目前狀態的清單（例如逾期清單）回答；「這幾天」這類模糊期間仍由模型判斷。
  - 主體判斷：去掉候選 Capability 識別參數的 `semanticTerms` 與編號後沒有其他文字時，不視為其他主體（「單號 R-1001」不是其他公司）。
  - 提示補充：依某個日期或事件（例如建立）統計的 Tool，不回答問另一個日期或事件（例如出貨、交貨）的問題。
- 問題寫了單號時（「R-1001 這張單…」），「這張」指那張單，不要求在頁面上選取。

## D10 必要條件（Phase B，FR-011）

- Capability 新增選填 `requireOneOf`（至少兩個已宣告的選填參數）。
- 檢查放在 binding 解析（LLM 選 Tool 與規則式比對共用）：都沒有值時回 `MISSING_REQUIRED_FILTER`（澄清），問題列出這些參數 `semanticTerms` 的第一個；不附「目前可以查詢」清單，因為問題已說明要補充什麼。

## D11 Manifest 的查詢參數對應（Phase B）

- 確認結果：參數改名已由 `argumentMappings[].name` 支援；列表的回傳外層由 `listSummary.itemsPointer` 解包。
- B2 新增選填 `response.structuredOutputPointer`：單筆物件的輸出從這個位置開始（只經過物件屬性），拿掉上游外層。原因是保留外層時 `Data.清單[i].欄位` 是第 5 層，超過 Result Policy 的深度上限 4，投影失敗。`structuredOutputSchema` 必須是指向位置 schema 的子集；沒有 `structuredOutputSchema` 時不能使用。
- 第一個客戶的列表類 Tool 設計記錄在客戶 repo，核心只以合成客戶驗證。

## D12 相容性與版本

- 新增欄位全部為選填：Capability Pack `comparesWith`、`requireOneOf`、`dateRange`、binding `DATE_RANGE`；Tool 定義 `x-label` 等；manifest `listSummary` 與 D11 的參數對應。舊檔案不需修改（SC-005）。
- LLM 選 Tool 的回覆格式新增 `subjectScope`（內部格式，不是公開合約）。
- 產品版本：018 完成後發布 `1.0.0-rc.2`，供客戶的部署環境驗證；正式版 `1.0.0` 仍延後。
