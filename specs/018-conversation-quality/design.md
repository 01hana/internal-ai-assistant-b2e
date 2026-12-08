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
   - 客戶 repo 的 `assistant.config.json`（本機）與 deploy profile（部署）新增 `queryScopePolicies`（相對路徑清單）。
   - `local:start` 與 deploy-kit 的 `prepare-delivery` 讀取這些檔案；deploy-kit 把它們放進交付目錄並以唯讀方式掛進 Core，自動設定 `ASSISTANT_QUERY_SCOPE_POLICY_PATHS_JSON`。
   - `assistant validate` 已驗證 query-scope，不變。
2. **LLM 層**：LLM 選 Tool 的 JSON 回覆新增必填欄位 `subjectScope`：
   - `current`：問題的對象是登入者自己的公司（含沒有指名對象）。
   - `other`：指名了其他公司、廠商、客戶、部門或個人。
   - `unclear`：提到的對象無法判斷是否屬於登入公司。
   - `decision: "select"` 時 `subjectScope` 必須是 `current`，否則伺服器改判為 `OTHER_SUBJECT` 或 `UNCLEAR_SUBJECT`，不執行 Tool。
   - 例外：Capability 的參數宣告 `subjectParameter: true`（例如以往來對象篩選），且 LLM 把該對象填入這個參數並通過驗證時，視為 `current`。018 只定義這個欄位與驗證，不提供中文名稱類參數（不在範圍）。
- 新的拒答原因碼 `OUT_OF_SCOPE_SUBJECT`（`no_answer`）與澄清原因碼 `UNCLEAR_SUBJECT`（`clarification_required`）；訊息依 D6。
- 追問：`previous` 只提供主題與參數，不提供對象；LLM 對追問句一樣要判斷 `subjectScope`。

## D3 沒有合適的 Tool（問題 2）

- `time-range.parser.ts` 新增「可辨識但不一定提供」的期間：`yesterday`、`tomorrow`、`last_week`、`next_week`、`last_month`、`next_month`、`recent_days`（這幾天、最近、近期）。這些期間只用來判斷，不改變現有 `today`／`this_week`／`this_month` 的解析結果。
- 選擇前檢查（伺服器）：問題辨識出期間時，至少要有一個可用 Capability 的期間參數包含它（考慮 D4 的比較宣告），否則直接回 `UNSUPPORTED_PERIOD`（`no_answer`），不呼叫 LLM。
- 選擇後檢查：沿用 `explicitTimeRangeMatches()`，並納入新期間。
- LLM 指示新增：只有在 Tool 的輸出能直接回答問題的主題、對象與期間時才可選擇；輸出只是相關但不相同（例如問「快到期的單有哪些」，Tool 只有逾期數量）必須回 `none`。提供給 LLM 的 Tool 描述已含 `outputSummary`，不另外增加欄位。
- `LLM_NO_MATCH` 的訊息改為 D6 的格式（說明查不到，列出可查詢的資料）。

## D4 比較題（問題 3）

- Capability Pack v1 的 enum 參數值新增選填欄位 `comparesWith`：例如 `{"value": "this_week", "comparesWith": "last_week"}`，表示該期間的 Tool 輸出已包含與上一期的比較。parser 驗證 `comparesWith` 必須是 D3 的期間代碼。
- `explicitTimeRangeMatches()`：問題的期間恰為 `{X, comparesWith(X)}` 時，允許選擇 `X`。D3 的選擇前檢查同樣適用。
- 出現兩個期間但沒有宣告比較：維持拒絕，原因碼改為 `UNSUPPORTED_COMPARISON`，訊息建議分開問。
- r8：`DEPENDENT_FOLLOW_UP` 只在有上一題（`priorCapabilityFrames` 非空）時才能造成 `mustClarifyFollowUp`；沒有上一題時照一般問題處理。
- 客戶只有在確認 Tool 的比較期確實是上一期時才宣告 `comparesWith`。

## D5 一般用語（問題 4）

- Tool 定義 v1 的輸出 schema 屬性新增選填的顯示資訊（JSON Schema 擴充關鍵字，`x-` 開頭以免與標準衝突）：
  - `x-label`：欄位中文名稱。
  - `x-value-labels`：代碼值對中文名稱（例如 `{"Current": "本期", "Previous": "上一期", "up": "上升"}`）。
  - `x-format`：`datetime`、`date`、`percent`、`ratio`（0.8 → 80%）、`weight-kg` 等固定清單。
  - Tool 定義的 JSON Schema（`packages/assistant-cli/schemas/tool-definition.v1`）與 Core 的 Tool Registry 驗證都接受這些欄位；舊定義沒有也能載入（SC-005）。
- `GenerationContextProjectorService`：依顯示資訊把 facts 轉為 `{中文名稱: 顯示值}`，日期轉 Asia/Taipei，代碼值轉中文；沒有 `x-label` 時用 `description`，兩者都沒有時保留原名並記錄 `display_label_missing`（audit）。
- Finalizer：回答中若出現證據的原始欄位名稱或代碼值（長度 ≥ 3、英數字），以對應的中文取代；仍無法取代時以安全訊息取代並寫 audit `answer_internal_term_blocked`。
- 生成指示新增：不得輸出英文欄位名稱或代碼，數字附上單位與期間（已有）。

## D6 澄清與拒答訊息（問題 5）

- 新增 `AssistantGuidanceMessageService`（`src/assistant/answer/`），所有澄清與拒答文字都由它產生，輸入為原因碼與可選的細節（缺少的條件、不支援的期間），輸出為文字與 suggestions。
- 內容固定為三段：原因（一句）、目前可查詢的資料（`LlmToolSelectionService.describeAvailable()` 的結果，已依 Customer／權限過濾；規則式模式改用 `AvailableCapabilityService`）、建議問法（assistant-experience 的 suggestions，最多 3 個，作為 SSE `final.suggestions`）。
- 取代現有固定字串：`answer-decision.service.ts` 的「請補充更明確的查詢目標」、`no-answer-gate.service.ts` 的 `LLM_*` 訊息、pipeline 的 `capabilityClarification` 與 `followUpClarification`。工具執行失敗、權限不足的訊息只補上「可以怎麼做」，不列出可查詢資料。
- 原因碼對應（新增或改寫）：`OUT_OF_SCOPE_SUBJECT`、`UNCLEAR_SUBJECT`、`UNSUPPORTED_PERIOD`、`UNSUPPORTED_COMPARISON`、`NO_MATCHING_TOOL`（原 `LLM_NO_MATCH`）、`SELECTION_FAILED`、`MISSING_REQUIRED_FILTER`（D10）。SSE 的 `noAnswerReason` 列舉不變，原因碼只寫入 audit。

## D7 一致性（不確定性）

- 程式預設 `ASSISTANT_LLM_TOOL_SELECTION_ENABLED=true`，`.env.example` 同步（FR-008）。
- D2 規則層、D3 期間檢查、D4 比較、D10 必要條件都在伺服器以確定性規則處理；LLM 只負責「主題對應哪個 Tool」與「對象範圍」。
- LLM 選 Tool 的呼叫：若供應商與模型支援，設定 `temperature: 0`（`LlmProvider` 介面新增選填 `temperature`，OpenAI provider 只在模型支援時傳送）。是否支援在 Phase A 開始時確認；不支援時只靠 D1 的重複執行評估。
- 驗收看 SC-002 的一致率。

## D8 列表摘要（Phase B，FR-009）

- Connector manifest 的 read operation 新增選填 `listSummary`：
  ```json
  { "itemsPointer": "/data", "maxItems": 20, "fields": ["recordNo", "status", "dueDate"],
    "groupCounts": ["status"], "sortBy": { "field": "dueDate", "order": "asc" } }
  ```
- Connector Runtime 在上游回應通過 `bounded-json-response` 的位元組檢查後、`response-extractor` 前執行摘要，輸出 `{ totalCount, groupCounts, items, truncated }`；manifest 的 output schema 描述的是摘要後的形狀。
- 上游回應的位元組上限沿用 operation 的 `limits`（上限由 SDK 常數控制）；超過時 fail closed，錯誤碼 `upstream_response_too_large`，Core 依 D6 回覆「請縮小範圍」。
- `maxItems` 上限 20；`fields` 必須存在於上游 item schema；`groupCounts` 只能用 enum 或布林欄位。
- 放在 `connector-sdk`，屬於新增功能（minor 版本）。

## D9 日期區間參數（Phase B，FR-010）

- Capability 參數新增類型 `date_range`：
  ```json
  { "parameterName": "dueDate", "type": "date_range", "required": false,
    "periods": ["today", "tomorrow", "this_week", "next_week", "yesterday"],
    "argumentNames": { "start": "dueDateStart", "end": "dueDateEnd" } }
  ```
- LLM 只能填期間代碼；伺服器以 Asia/Taipei、一週從週一開始計算日期（`YYYY-MM-DD`），填入 Tool 的 `argumentNames`。期間代碼必須與問題中辨識出的期間一致（沿用 D3 的檢查）。
- Binding 的 argument 對應規則新增 `fromDateRange`，由 `capability-binding.rules.ts` 處理。

## D10 必要條件（Phase B，FR-011）

- Capability 新增選填 `requireOneOf: ["recordNo", "dueDate", ...]`（參數名稱清單）。
- LLM 選擇後，伺服器檢查至少有一個參數有值；沒有時回 `MISSING_REQUIRED_FILTER`（澄清），D6 的訊息列出這些參數的中文說明（取自 Capability 參數的 `semanticTerms` 第一個）。

## D11 Manifest 的查詢參數對應（Phase B）

- 常見的上游 API 參數命名與 Tool 參數不同（例如大駝峰），回傳也常包一層 `{ code, message, data }`。Phase B1 先確認現有 manifest 的 query 對應與 response pointer 能否處理；不能時補上「參數改名」與「回傳外層解包」，同樣以選填欄位加入 manifest。
- 第一個客戶的列表類 Tool 設計記錄在客戶 repo，核心只以合成客戶驗證。

## D12 相容性與版本

- 新增欄位全部為選填：Capability Pack `comparesWith`、`requireOneOf`、`date_range`、`subjectParameter`；Tool 定義 `x-label` 等；manifest `listSummary` 與 D11 的參數對應。舊檔案不需修改（SC-005）。
- LLM 選 Tool 的回覆格式新增 `subjectScope`（內部格式，不是公開合約）。
- 產品版本：018 完成後發布 `1.0.0-rc.2`，供客戶的部署環境驗證；正式版 `1.0.0` 仍延後。
