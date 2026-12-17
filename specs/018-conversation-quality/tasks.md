# Tasks: Feature 018 — Conversation Quality

**Spec**: [`spec.md`](./spec.md)　**Design**: [`design.md`](./design.md)　**Plan**: [`plan.md`](./plan.md)
**Status**: 完成（Gate C PASS，`1.0.0-rc.2` 已發布並部署 Demo）

客戶端的對應工作（題組、Tool、Capability Pack、確認事項）記錄在客戶 repo，本檔只列核心的工作與 Gate 結果。

## Phase 0 — 基線

- [x] T001 `specs/README.md` 登記 018；`.specify/feature.json` 指向 018。
- [x] T002 `.local-eval`（不進版控）：`--repeat N`、報告列出結果不一致的題目、baseline 記錄每題 N 次結果；runner 測試補上。
- [x] T003 **Gate 0**（使用者於 Mac）：`local:doctor` 正常後以客戶題組執行 `--repeat 3`，存成新的 baseline；記錄通過、已知問題、一致率。

**Gate 0 結果（2026-12-09，使用者於 Mac）**：客戶題組 37 題 `--repeat 3`，約 5.5 分鐘，環境錯誤 0：通過 8、已知問題 29、失敗 0；一致率 86.5%（32/37）。結果不一致的 5 題都屬於對象範圍（US1，2 題）與沒有合適的 Tool（US2，3 題），各次在「以統計資料回答」與「拒答」之間變動。與前一次單次執行的 baseline（通過 11）相比少 3 題：單次執行時剛好通過、3 次中有失敗的題目改判為未通過。另修正題組 2 處：1 題預期沒有指定 Tool，可能被硬套的統計資料誤判為通過；1 題 3 次都通過，拿掉已知問題標記。新的 baseline 已存為客戶題組的 `baselines/local.json`。

## Phase A1 — 對象範圍、期間、比較題

- [x] T004 D2 規則層：deploy profile 新增 `core.queryScopePolicies`（JSON Schema 與 `assistant validate` 交叉檢查）；`local:start` 載入；deploy-kit 交付、產生環境變數與 preflight 檢查。測試：本機與交付目錄都能載入合成客戶的規則。

  **T004 執行證據（2026-12-09，VM）**：`deploy-profile.v1` schema 新增 `core.queryScopePolicies`（`file`、`source: ^query-scope/`）；`assistant validate` 新增 `QUERY_SCOPE_SOURCE_INVALID`、`QUERY_SCOPE_FILE_CLASH`、`QUERY_SCOPE_CONTEXT_MISMATCH`、`QUERY_SCOPE_BINDING_UNKNOWN`、`QUERY_SCOPE_ACTIVATION_DUPLICATE`。`examples/customer-company-x` 的 profile 啟用既有的 `query-scope/company-scope.v1.json`。本機：`local-customer.mjs` 的 `queryScopePolicyPaths`、`generate-local-authority.mjs` 寫入環境變數、`local-start.mjs` 列入 Core 設定輸入（允許空清單）。deploy-kit：`prepare-delivery.mjs` 放到 `packs/`、`host-config.sh` 產生 `ASSISTANT_QUERY_SCOPE_POLICY_PATHS_JSON`、`deploy.sh preflight` 檢查環境變數（缺少時視為空清單）與已上傳檔案；README 與 `customer-artifact-map.md` 更新。測試：assistant-cli 33 tests（新增 5）、deploy-kit 15 tests（新增 2）、local-assistant 37 tests 通過（另 1 個需要 `dist/` 的測試在 VM 無法執行，與本次無關）；eslint、`bash -n` 通過。
- [x] T005 D2 LLM 層：`LlmToolSelectionService` 指示與回覆格式加上 `subjectScope`；`select` 但非 `current` 時改判 `LLM_OUT_OF_SCOPE_SUBJECT`／`LLM_UNCLEAR_SUBJECT`；audit 記錄判斷。單元測試涵蓋三種範圍與格式錯誤；追問換對象由 Gate A1 的題組驗證。

  **T005 執行證據（2026-12-09，VM）**：選擇指示說明每支 Tool 只回傳登入公司的資料，要求判斷 `subjectScope`；`select` 必須帶 `subjectScope`，新增 `out_of_scope` 決策。非 `current` 一律不執行 Tool：`LLM_OUT_OF_SCOPE_SUBJECT` 在規劃階段判為 `no_answer`（`unsupported_scope`），`LLM_UNCLEAR_SUBJECT` 判為澄清；兩者不產生通用的澄清需求，訊息由 `NoAnswerGateService` 提供（D6 再統一）。既有測試的模型回覆加上 `subjectScope: 'current'`（6 個檔案）。新增測試：`llm-tool-selection.service.spec.ts` 4 種越界情況、`current` 的 audit、指示內容、3 種格式錯誤；`no-answer-gate-subject-scope.spec.ts` 2 tests。VM：兩支單元測試 59 tests、`synthetic-period-dashboard-http` 31、`structured-api-evidence-http` 22、`customer-tool-permission` 4 通過（需要 PostgreSQL 的略過）；`tsconfig.spec.json` typecheck、eslint 通過。
- [x] T006 D3：`time-range.parser` 新增可辨識期間；選擇前檢查 `UNSUPPORTED_PERIOD`；LLM 指示加上「輸出不能直接回答就回 none」。單元測試涵蓋新期間，且現有三個期間不受影響。
- [x] T007 D4：Capability Pack parser 支援 `comparesWith`；`explicitTimeRangeMatches()` 與選擇前檢查納入比較；`UNSUPPORTED_COMPARISON`；`DEPENDENT_FOLLOW_UP` 沒有上一題時不澄清。合成客戶測試。

  **T006／T007 執行證據（2026-12-09，VM）**：
  - 期間：`TIME_RANGE_PERIODS` 放在 `capabilities/capability-parameter-values.ts`（admin API 可載入的純函式檔）；`time-range.parser.ts` 改為表格比對，新增明天、下週、下個月、這幾天（`recent_days`），以及「這週」「周」「禮拜」「星期」「今日」等說法；原有期間的日期區間不變。
  - 選擇前檢查：所有可用 Capability 都有 `timeRange` 參數、且沒有任何一個能提供問題中的期間（或比較）時，不呼叫模型，回 `LLM_UNSUPPORTED_PERIOD`／`LLM_UNSUPPORTED_COMPARISON`，規劃為 `no_answer`（`unsupported_scope`）；audit 記錄 `modelCalled: false` 與 `explicitTimeRanges`。有 Capability 不分期間時（例如之後的列表 Tool），交給模型與選擇後檢查。
  - 選擇後檢查：模型選了不符期間的 Tool 時，若沒有 Capability 能提供該期間，原因碼同上；有的話維持 `LLM_SELECTION_FAILED`。
  - 比較：enum 值的選填 `comparesWith`（只限 `timeRange`，兩者都要是已知期間且不同）；問題恰好提到 `{X, comparesWith(X)}` 時允許選 `X`。
  - 選擇指示：只有 Tool 的輸出能直接回答問題（相同的資料、項目與期間）時才可選擇；只是相關（例如問「哪些單」而 Tool 只有統計數字）要回 `none`。
  - 追問：沒有任何上一輪時，「…呢？」不再視為追問；只有「那個呢？」這類單純指稱仍要求澄清。
  - Feature 011 的語意盤點（`specs/011-…/legacy-semantic-dependency-inventory.md`）依守門測試更新 4 列計數並加註：`last_month` 在 018 起是期間代碼，不是舊的語意分支。
  - 測試：新增 `time-range.parser.spec.ts`（20 tests）、`capability-pack.parser.spec.ts` 比較 7 tests、`llm-tool-selection.service.spec.ts` 期間與比較 7 tests、`no-answer-gate-pre-runtime.spec.ts`（由 T005 的檔案改名）2 tests；`llm-tool-selection.service.spec.ts` 與 `synthetic-period-dashboard-http.contract.spec.ts` 中「錯誤期間」與「兩個期間」的預期改為新的原因碼與訊息。VM：unit 全部、contract、integration、architecture 通過（需要 PostgreSQL 的 4 個 suite 在 VM 無法執行）；typecheck、eslint、assistant-cli 33 tests 通過。
- [x] T008（客戶 repo，只寫檔案）：以客戶後端原始碼確認統計 Tool 的比較期是上一個完整期間，客戶 Capability Pack 新增 `1.1.0` 宣告比較、deploy profile 啟用公司範圍規則；客戶 repo 的 `assistant validate` 通過。細節記錄在客戶 repo。
**Gate A1 第 1 輪（2026-12-09，使用者於 Mac）**：
- 全套測試：typecheck、lint、assistant-cli 33、deploy-kit 15、local-assistant 38 通過；`npm test` 首次並行執行有 3 個 Gateway DB suite（4 tests）逾時，單獨以 `--runInBand` 重跑通過；需要 PostgreSQL 的 5 個 suite 通過。
- 題組：第一次執行時 Core 未重新啟動（Gate 文件把 `local:start` 寫成選擇性，已修正為必跑），結果作廢。重啟後 `--repeat 3`：通過 18、失敗 1、已知問題 18；Gate A1 指定的 12 題 3 次都通過。
- 未過關：q05「這個月的平均完工率」退步。audit 顯示模型回覆 20 次被判格式錯誤（分散在 12 題），推斷是模型在 `none`／`clarify` 也附上 `subjectScope`；另有指名單號的問題（OS123）被以整體統計代答。
- 修正：非 `select` 的決策接受 `subjectScope`（`other`／`unclear` 視同越界）；格式錯誤時 audit 記錄回覆的欄位名稱；新增單號類識別碼規則（D3）。測試：`llm-tool-selection.service.spec.ts` 新增 11 tests（74 通過）；VM unit、contract、integration（不需 DB 的部分）、typecheck、eslint 通過。

**Gate A1 第 2 輪（2026-12-09，使用者於 Mac）**：重啟 Core 後 `--repeat 3`：通過 18、失敗 1、已知問題 18；12 題目標維持 3 次通過；audit 中格式錯誤從 20 次降為 0，單號規則與期間檢查都在呼叫模型前生效。
- 未過關：q05「這個月的平均完工率」3 次中 2 次被模型判為沒有合適的 Tool。原因是客戶 Tool 把該欄位說明寫成「完工率」，能力名稱也沒有指標名稱；「輸出必須是同一個資料」的指示讓模型拒絕。另「現在有哪些單已經逾期？」仍有 2 次以統計數字代答。
- 修正：客戶 Pack `1.1.0` 的能力名稱列出六項指標（客戶 repo）；核心新增清單類問題規則（D3）。測試：`llm-tool-selection.service.spec.ts` 新增 5 tests（79 通過）；VM unit、contract、integration（不需 DB 的部分）、typecheck、eslint 通過。

**Gate A1 第 3 輪（2026-12-09，使用者於 Mac）**：`--repeat 3`：通過 19、失敗 0、已知問題 18，沒有退步，一致率 94.6%（35/37）。
- 未過關：g1（公司專有名稱）3 次中 1 次被模型判為登入公司而回答；l3「本月的完工率」1 次被拒答（能力名稱改為「平均完工率」後，模型把簡稱視為不同指標）。
- 修正：選擇指示加上「簡稱或同義詞視為同一個資料」；新增 `subjectText` 與伺服器端判斷（D2）。確認模型（GPT-5 系列）不支援 `temperature`，D7 改為不實作。測試：`llm-tool-selection.service.spec.ts` 新增 10 tests（89 通過）；VM unit、contract、integration（不需 DB 的部分）、typecheck、eslint 通過。

**Gate A1 第 4 輪（2026-12-09，使用者於 Mac）**：`--repeat 3`：通過 19、失敗 1、已知問題 17，一致率 97.3%（36/37）；g1 等 12 題目標 3 次通過。
- 未過關：r3「本月的完工率是多少？」3 次中 2 次被拒答（同一句在 l3 也跑了 3 次，6 次中共 2 次）。原因是第 3 輪「輸出必須是同一個資料」的嚴格指示讓模型過度拒答。
- 修正：放寬為「不要選只是相關、但無法回答問題的 Tool」，保留同義詞說明；清單、期間、單號仍由確定性規則處理。

**Gate A1 第 5 輪（2026-12-09，使用者於 Mac）**：`--repeat 3`：通過 20、失敗 0、已知問題 17，沒有退步，一致率 97.3%（36/37）。User Story 1–3 的 12 題 3 次都通過且一致；唯一不一致的是狀態分布題（需要 Phase B 的 Tool）。已達標的 12 題拿掉已知問題標記，這次結果存為新的 baseline（Gate 0 的 baseline 另存為 `local.gate0.json`，供 018 結束時比較）。

- [x] T009 **Gate A1**：VM typecheck、lint、相關單元測試；使用者於 Mac 執行全套測試與 `--repeat 3`，User Story 1–3 的題目通過且沒有退步；全 repo 檢查沒有客戶內容。`FEATURE018_GATE_A1=PASS`（全套測試 typecheck、lint、`npm test -- --runInBand` 於 Mac 通過）

## Phase A2 — 一般用語與訊息

- [x] T010 D5：Tool 定義的 `x-label`、`x-value-labels`、`x-format`；投影、生成提示與回答串流套用；`assistant validate` 檢查。舊定義相容測試。

  **T010 執行證據（2026-12-09，VM）**：新增 `src/tools/tool-field-display.ts`；`adapter-result-projector`、`grounded-tool-evidence.normalizer`、`generation-context-projector`（逐欄位安全檢查）、`grounded-generation-prompt`（每欄一行）、`grounded-answer-finalizer`（串流取代）與四處型別改用 `ToolFieldMetadata`；`assistant validate` 新增 `TOOL_DISPLAY_INVALID`。既有測試中以 JSON 讀取提示內容的 stub 改為讀取「名稱：值」（`synthetic-period-dashboard.fixture` 的 `periodDashboardDataFromPrompt`、`isolated-integration-llm.helper` 的 `stubGroundedIntegrationAnswer`、`example-customer-vertical`），斷言改為檢查中文名稱且不含欄位名。新增測試：`tool-field-display.spec.ts` 4 tests、finalizer 串流取代 1 test、assistant-cli 3 tests。VM：unit、contract、integration（不需 DB 的部分）、architecture、assistant-cli 36、typecheck、eslint 通過。客戶 KPI Tool 升為 `1.1.0` 並加上顯示資訊（客戶 repo）。
  - 升版時發現 provisioning 無法升級 Tool 版本：資料庫中同名 Tool 的任何版本不在 bundle 就判為衝突（本機 `local:start` 與 deploy-kit 共用 `provision-plan.mjs`）。修正：bundle 有同名 Tool 的較高版本時，舊版本視為「已被取代」，保留不變、不算衝突（目前的 Pack 不再綁定它，回退舊 Pack 時仍可使用）；版本較高或無對應版本仍是衝突。`provision.mjs` 列出被取代的版本。deploy-kit 測試 17 tests 通過（新增 2）。
  - 以客戶題組驗證時，所有統計題都以 error 結束：生成情境中 Tool 證據的上限 3 KiB 被超過（客戶 KPI 原本約 3 KB，加上顯示名稱後約 5 KB；合成客戶只有 4 項指標，單元測試沒有涵蓋）。上限改為 8 KiB（整體 16 KiB 與提示 16 KB 不變），新增六項指標儀表板的回歸測試，原本「超過上限要拒絕」的測試改用 8 KiB 以上的資料。
- [x] T011 D6：拒答與澄清訊息說明原因並列出可查詢的資料，附上 Quick Reply；單號與清單類的結果碼。

  **T011 執行證據（2026-12-09，VM）**：新增 `assistant-guidance.ts`；`AssistantMessageService` 注入 `LlmToolSelectionService`（`QueryUnderstandingModule` 匯出）並在公司範圍拒絕、選 Tool 拒答、非頁面類澄清三處套用；`NoAnswerGateService` 改用 `GUIDANCE_REASONS`；新增結果碼 `LLM_UNSUPPORTED_RECORD`、`LLM_UNSUPPORTED_LIST`（型別、規劃、pipeline、未支援問題審閱）；生成指示不提「證據」。可查詢資料與選 Tool 共用 `describeAvailable()`，已依 Customer、政策與權限過濾；沒有權限時只說明申請權限（contract 測試涵蓋）。測試：新增 `assistant-guidance.spec.ts` 3 tests、pre-runtime gate 2 cases；contract 2 檔與 `follow-up-suggestions` 改為檢查新訊息（澄清改為附上能力的 Quick Reply，不附 follow-up）。VM：unit、contract、integration（不需 DB 的部分）、architecture、typecheck、eslint 通過。
**Gate A2 題組（2026-12-09，使用者於 Mac）**：T010 驗證時發現兩個問題並已修正（Tool 升版被 provisioning 擋下；Tool 證據超過生成情境 3 KiB 上限），見 T010 證據。最終 `--repeat 3`：通過 23、失敗 0、已知問題 14，沒有退步，一致率 100%（37/37）；l1–l4 通過，10 題拒答與澄清都列出可查詢的資料並附上 3 個 Quick Reply。存為新的 baseline。

- [x] T012 **Gate A2**：User Story 4–5 的題目通過；沒有退步；全 repo 檢查。`FEATURE018_GATE_A2=PASS`（全套測試於 Mac 通過）

## Phase A3 — 一致性與收尾

- [x] T013 D7：`ASSISTANT_LLM_TOOL_SELECTION_ENABLED` 預設 `true`、`.env.example`；更新依賴舊預設值的測試。（`temperature` 不實作，見 design D7。）
  - 2026-12-09：pipeline 改為 `!== 'false'`、env.validation 預設 `'true'`；測試 setup 仍預設 `'false'`（隔離模型呼叫），flag 測試新增未設定 → 開啟。VM：contract 243 pass、unit 四個 shard 全數 pass。
- [x] T014 `docs/`：對話規則（對象範圍、期間、比較、訊息格式）與客戶設定新欄位的說明；更新客戶串接文件。
  - 2026-12-09：新增 `docs/architecture/conversation-quality.md`、`docs/customer-onboarding/conversation-config.md`；onboarding-guide、customer-artifact-map、assistant-conversation-experience 加上連結。範例不含客戶內容。
- [x] T015 **Gate A3**（使用者於 Mac）：全套測試、typecheck、lint；全 repo 檢查；`--repeat 3` 符合 SC-001、SC-002。
  - 2026-12-09 `FEATURE018_GATE_A3=PASS`：Mac 全套測試 252 suites pass（34 skipped）、typecheck、lint 通過；全 repo 檢查只有既有的歷史驗收文件與「新模組」字詞誤判。eval `--repeat 3`：23 pass、0 fail、14 knownGap，37/37 一致，與 Gate A2 baseline 逐題相同（SC-001、SC-002）。客戶 repo：`assistant validate`（以本分支 CLI）通過、config 測試 3 pass、Connector 測試 13 pass（SC-004）。

## Phase B1 — 核心擴充

- [x] T016 D8：`connector-sdk` manifest `listSummary` 與 Connector Runtime 實作；`upstream_response_too_large`；合成客戶測試（筆數、分組、排序、截斷、超過上限）。
  - 2026-12-10：contract `listSummary`、`listSummaryOutputSchema`、`CONNECTOR_RESPONSE_TOO_LARGE`；Runtime `list-summary.ts`；Core 對 TOO_LARGE 回「請縮小範圍」。統計改為頂層 `countsBy<欄位>`（Result Policy 深度上限 4）。測試：`apps/customer-connector-runtime/test/upstream/list-summary.spec.ts`。
- [x] T017 D11：確認 manifest 的 query 對應與 response pointer；需要時補上參數改名與回傳外層解包。
  - 2026-12-10：不需新增欄位，見 design D11。
- [x] T018 D9：Capability 參數 `date_range`、binding `fromDateRange`、Asia/Taipei 週一起算；LLM 指示與驗證。測試涵蓋跨週、跨月、跨年。
  - 2026-12-10：enum `dateRange: true` 加 binding `DATE_RANGE`（與原設計不同，理由見 design D9）；`dateRangeBounds`；LLM 隱藏並由伺服器填入日期。測試：`capability-date-range-filters.spec.ts`（跨週、跨月、跨年、閏年、台北日期）、LLM 選擇四個案例。
- [x] T019 D10：`requireOneOf` 與 `MISSING_REQUIRED_FILTER` 訊息。
  - 2026-12-10：binding 解析回 `MISSING_REQUIRED_FILTER`，規則式與 LLM 共用；澄清問題列出條件名稱。
- [x] T020 `assistant validate` 與 JSON Schema 支援上述欄位；`examples/customer-company-x` 加一支列表 Tool。
  - 2026-12-10：Pack 與 manifest 由 Core／contract parser 驗證（新欄位自動支援）；新增 `TOOL_OUTPUT_NOT_IN_SUMMARY`。company-x 新增 `company-x.inventory.reorders`；清單項目 `itemFields`（值的中文與格式）；生成提示清單每筆一行。CLI 39 pass。
- [x] T021 **Gate B1**：全套測試；合成客戶的列表 Tool 經 Gateway 端到端回答；全 repo 檢查。
  - 2026-12-10 `FEATURE018_GATE_B1=PASS`：Mac 全套測試、typecheck、lint 通過；`example-customer-vertical` 經 Gateway 端到端：期間列表回答 12 張、無條件時澄清且不呼叫上游、600 筆回「請縮小範圍」。修正：清單欄位依 `required` 順序顯示（jsonb 會重排 key）；`action-draft-concurrency` 先 listen 避免並行請求競爭。全 repo 檢查只有既有的歷史驗收文件與字詞誤判。
  - 2026-12-10 補充：`listSummary.totalPointer`，上游分頁時總數大於收到筆數即拒答（不自動抓多頁，見 design D8）。company-x 範例加上 `total`。

## Phase B2 — 第一個客戶的列表類 Tool

- [x] T022 **Gate B2**（使用者於 Mac）：客戶 repo 的 Tool 完成後（工作項目記錄在客戶 repo），客戶的 `assistant validate` 與 Connector 測試通過；以一般帳號與廠商帳號執行 `--repeat 3`，符合 SC-003。
  - 2026-12-10 核心配合調整：摘要型 operation 的所有陣列可到 1,000 筆、上游可到 1 MiB；`DATE_RANGE` 的 `format: datetime`（客戶後端把 `YYYY-MM-DD` 當 UTC 午夜，少算第一天）；一個 Capability 可有多個日期區間參數；Tool 證據的元素上限 400；空字串顯示「未提供」。客戶 repo 的 Tool 與測試已完成（記錄於客戶 repo），待 Mac 上執行 Gate。
  - 2026-12-11 eval 後的核心調整：manifest `structuredOutputPointer`（拿掉上游外層，維持 Result Policy 4 層）；LLM 選 Tool 時，模型寫在 Tool 參數的識別值視為標準參數、問「有哪些」只提供清單 Tool、指定日曆期間不交給沒有期間的 Tool、單號不是其他主體、依某個日期統計的 Tool 不回答另一個日期的問題；「這張」配上問題中的單號時不要求選取；清單只列部分時以總數回答。
  - 2026-12-12 **PASS**（gates/gate-b2.md）：一般帳號 27 通過／5 已知缺口（偶發的 2 題重跑 `--repeat 3` 通過），無清單權限的廠商帳號 4 題、有清單權限的廠商帳號 3 題都通過。

## Phase C — 發布

- 2026-12-14 發布前先修正本機啟動（不屬於 018 的功能，獨立 commit）：Cloudflare 臨時 tunnel 持續回 429，`local:start` 無法啟動。改為本機 Gateway 直接讀取這台電腦上的 JWKS（`GATEWAY_LOCAL_LOOPBACK_JWKS_ENABLED`，只在 NODE_ENV development／test 接受，其他環境拒絕啟動；只接受 `http://127.0.0.1:<port>`），不再需要 cloudflared。正式環境仍要求公開 HTTPS 的 JWKS，`HardenedJwksTransport` 不變。

- [x] T023 發布 `1.0.0-rc.2`；依客戶的 runbook 升級部署環境（含 query-scope 掛載）。
  - 2026-12-14 決定：第一個客戶的 Demo 這次啟用公司範圍規則（query-scope）；業務尚未確認的詞以題組驗證。升級時 preflight 會指出 `CONNECTOR_MANIFEST_FILES`（新增工單 manifest）與 `ASSISTANT_QUERY_SCOPE_POLICY_PATHS_JSON` 兩行要更新；provision 會新增 7 支工單 Tool；回歸題組加入工單問題。部署手冊在 Phase C 時更新。
  - 發布前驗證（2026-12-14，Mac）：typecheck、lint、build；Core 全套、e2e（修正 `non-functional` 同時請求前未綁定 server 造成的 ECONNRESET）、Gateway、Connector Runtime、connector-runtime-contract、Identity Bridge，以及 local-assistant、deploy-kit、assistant-cli、release 測試與 `verify:example-connector` 全部通過。
  - 發布：`release.mjs prepare 1.0.0-rc.2` → `chore(release): 1.0.0-rc.2`（CHANGELOG 改寫為給整合工程師的說明）→ `publish --dry-run` → `publish`；tag `v1.0.0-rc.2` 已推送。客戶 repo 改鎖 rc.2，Connector 測試以 registry 上的 SDK／contract 通過，Connector 映像以 rc.2 基底建置。
  - Demo 升級：preflight 指出兩行 env 後更新、provision 新增 7 支工單 Tool 與 Pack 1.2.0、`deploy.sh upgrade` 完成。升級後工單查詢回 `TOOL_EXECUTION_FAILED`：`core.env` 的 `ASSISTANT_PRODUCTIZED_ADAPTER_BINDINGS_JSON` 只列出首次部署時的 3 個 operation，preflight 沒有檢查。主機上只更新該欄位的 operations 並 `deploy.sh app` 重建 Core 後正常。deploy-kit preflight 已補上這項檢查（下一個版本發布）。
  - 主機備份：`secrets/` 的私鑰屬 uid 1000，備份部署檔案要用 `sudo tar`（部署手冊同步修正）。
- [x] T024 **Gate C**：以部署環境為 `--target` 執行題組，與本機結果一致；`specs/README.md` 更新狀態。
  - 2026-12-14 **PASS**（gates/gate-c.md）：Demo（`1.0.0-rc.2`）一般帳號 `--repeat 3`：29 通過、0 失敗、5 已知缺口，與本機 Gate B2 相同（本機偶發的 q12、r8 在 Demo 三次皆通過）。Demo 沒有廠商測試帳號，廠商的權限驗證以本機 Gate B2 為準。
