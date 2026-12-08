# Tasks: Feature 018 — Conversation Quality

**Spec**: [`spec.md`](./spec.md)　**Design**: [`design.md`](./design.md)　**Plan**: [`plan.md`](./plan.md)
**Status**: 進行中

客戶端的對應工作（題組、Tool、Capability Pack、確認事項）記錄在客戶 repo，本檔只列核心的工作與 Gate 結果。

## Phase 0 — 基線

- [x] T001 `specs/README.md` 登記 018；`.specify/feature.json` 指向 018。
- [ ] T002 `.local-eval`（不進版控）：`--repeat N`、報告列出結果不一致的題目、baseline 記錄每題 N 次結果；runner 測試補上。
- [ ] T003 **Gate 0**（使用者於 Mac）：`local:doctor` 正常後以客戶題組執行 `--repeat 3`，存成新的 baseline；記錄通過、已知問題、一致率。

## Phase A1 — 對象範圍、期間、比較題

- [ ] T004 D2 規則層：`assistant.config.json` 與 deploy profile 新增 `queryScopePolicies`（JSON Schema 與 `assistant validate`）；`local:start` 載入；deploy-kit `prepare-delivery` 放進交付目錄、compose 唯讀掛載並設定環境變數。測試：本機與交付目錄都能載入合成客戶的規則。
- [ ] T005 D2 LLM 層：`LlmToolSelectionService` 指示與回覆格式加上 `subjectScope`；`select` 但非 `current` 時改判 `OUT_OF_SCOPE_SUBJECT`／`UNCLEAR_SUBJECT`；`subjectParameter` 欄位與驗證；audit 記錄判斷。單元測試涵蓋三種範圍、格式錯誤、追問換對象。
- [ ] T006 D3：`time-range.parser` 新增可辨識期間；選擇前檢查 `UNSUPPORTED_PERIOD`；LLM 指示加上「輸出不能直接回答就回 none」。單元測試涵蓋新期間，且現有三個期間不受影響。
- [ ] T007 D4：Capability Pack parser 支援 `comparesWith`；`explicitTimeRangeMatches()` 與選擇前檢查納入比較；`UNSUPPORTED_COMPARISON`；`DEPENDENT_FOLLOW_UP` 沒有上一題時不澄清。合成客戶測試。
- [ ] T008 **Gate A1**：VM typecheck、lint、相關單元測試；使用者於 Mac 執行全套測試與 `--repeat 3`，User Story 1–3 的題目通過且沒有退步；全 repo 檢查沒有客戶內容。

## Phase A2 — 一般用語與訊息

- [ ] T009 D5：Tool 定義 schema 與 Tool Registry 接受 `x-label`、`x-value-labels`、`x-format`；Projector 轉換；Finalizer 取代與 `answer_internal_term_blocked`；生成指示。舊定義相容測試。
- [ ] T010 D6：`AssistantGuidanceMessageService` 與原因碼；取代 answer-decision、no-answer-gate、pipeline 的固定字串；suggestions 來自 assistant-experience。測試：可查詢資料依權限過濾、跨客戶不外洩。
- [ ] T011 **Gate A2**：User Story 4–5 的題目通過；沒有退步；全 repo 檢查。

## Phase A3 — 一致性與收尾

- [ ] T012 D7：`ASSISTANT_LLM_TOOL_SELECTION_ENABLED` 預設 `true`、`.env.example`；`LlmProvider` 選填 `temperature`，OpenAI provider 依模型支援傳送；更新依賴舊預設值的測試。
- [ ] T013 `docs/`：對話規則（對象範圍、期間、比較、訊息格式）與客戶設定新欄位的說明；更新客戶串接文件。
- [ ] T014 **Gate A3**（使用者於 Mac）：全套測試、typecheck、lint；全 repo 檢查；`--repeat 3` 符合 SC-001、SC-002。

## Phase B1 — 核心擴充

- [ ] T015 D8：`connector-sdk` manifest `listSummary` 與 Connector Runtime 實作；`upstream_response_too_large`；合成客戶測試（筆數、分組、排序、截斷、超過上限）。
- [ ] T016 D11：確認 manifest 的 query 對應與 response pointer；需要時補上參數改名與回傳外層解包。
- [ ] T017 D9：Capability 參數 `date_range`、binding `fromDateRange`、Asia/Taipei 週一起算；LLM 指示與驗證。測試涵蓋跨週、跨月、跨年。
- [ ] T018 D10：`requireOneOf` 與 `MISSING_REQUIRED_FILTER` 訊息。
- [ ] T019 `assistant validate` 與 JSON Schema 支援上述欄位；`examples/customer-company-x` 加一支列表 Tool。
- [ ] T020 **Gate B1**：全套測試；合成客戶的列表 Tool 經 Gateway 端到端回答；全 repo 檢查。

## Phase B2 — 第一個客戶的列表類 Tool

- [ ] T021 **Gate B2**（使用者於 Mac）：客戶 repo 的 Tool 完成後（工作項目記錄在客戶 repo），客戶的 `assistant validate` 與 Connector 測試通過；以一般帳號與廠商帳號執行 `--repeat 3`，符合 SC-003。

## Phase C — 發布

- [ ] T022 發布 `1.0.0-rc.2`；依客戶的 runbook 升級部署環境（含 query-scope 掛載）。
- [ ] T023 **Gate C**：以部署環境為 `--target` 執行題組，與本機結果一致；`specs/README.md` 更新狀態。
