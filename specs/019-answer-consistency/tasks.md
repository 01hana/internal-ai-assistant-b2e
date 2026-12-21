# Tasks: Feature 019 — Answer Consistency

**Spec**: [`spec.md`](./spec.md)　**Design**: [`design.md`](./design.md)　**Plan**: [`plan.md`](./plan.md)
**Status**: 進行中

客戶端的對應工作（題組、Tool 定義、Capability Pack）記錄在客戶 repo，本檔只列核心的工作與 Gate 結果。

## Phase 0 — 基線

- [x] T001 `specs/README.md` 登記 019；`.specify/feature.json` 指向 019。
- [ ] T002 **Gate 0**（使用者於 Mac）：`local:start` 後以客戶題組執行 `--repeat 3`，存成 019 的 baseline；記錄通過、已知問題、一致率與每題回應時間。
  - 參考（2026-12-18，穩定性修正後）：通過 28、失敗 1、已知問題 5，一致 30/34。唯一的失敗是 eval 工具沿用過期的 Connector 綁定（已修正 eval 工具），不是產品問題。

## Phase A — 伺服器排版、期間、數字檢查

- [ ] T003 D1 `renderToolEvidence`：單筆、清單、只有 1 筆的清單（改用單筆格式）、空清單、期間行；沿用 `tool-field-display`。純函式測試（合成客戶）：相同輸入逐字相同、只含允許的欄位、`itemOrder` 順序。
- [ ] T004 D1 `x-list-fields`：`tool-definition.v1` schema、`assistant validate`（欄位存在、在 Result Policy 範圍內）、投影時保留設定。
- [ ] T005 D2 期間起訖日：binding 解析結果帶出 `dateRangeBounds`；固定期間統計 Tool 的起訖日（含「到今天為止」）；證據 metadata 與資料區塊第一行。
- [ ] T006 D3 數字抽取與比對（純函式）：整數、小數、百分比、千分位、日期格式；可接受的值含顯示值、D2 起訖日與問題原文的數字。
- [ ] T007 D1／D3 生成流程：提示改為只寫結論；結論句逐句暫存、檢查、送出（SSE 即時輸出）；某句未通過時停止使用模型輸出，尚未送出任何句子時改送伺服器結論；超長或像清單時同樣處理；之後逐行送出資料區塊；audit `grounded_answer_lead_replaced`。測試：SSE 事件格式不變、逐句送出的順序、未通過的句子不出現在任何事件中。
- [ ] T008 **Gate A**（使用者於 Mac）：核心測試；題組 `--repeat 3`；本機畫面檢查單筆與清單各 2 題、連續問兩次資料區塊相同；記錄結論句替換次數與原因、第一個字與完成的時間。

## Phase B — 未指定期間、鎖定清單

- [ ] T009 D4 `whenUnspecified`：Capability Pack 型別、parser、`assistant validate`；LLM 選 Tool 與規則式比對都套用；`requireOneOf` 視為已有值；audit 原因碼。
- [ ] T010 D4 `ask`：沿用既有選項機制回覆期間選項，點選後不經 LLM 直接查詢；若需新增選項型別，記錄決策並維持 SSE 事件格式。
- [ ] T011 D5 鎖定清單：正規化雜湊、`assistant validate` 的四種情況、`assistant lock` 只新增；`examples/customer-company-x` 建立清單；文件。
- [ ] T012 **Gate B**：單元與 CLI 測試；以範例客戶示範修改已鎖定的 Tool 後 validate 失敗、還原後通過。

## Phase C — 客戶設定、發布、Demo

- [ ] T013 客戶 repo（只寫檔案）：Capability 宣告 `whenUnspecified`、清單 Tool 宣告 `x-list-fields`（Tool 內容變更需提升版本）、建立鎖定清單；題組更新預期（原已知問題的未指定期間題目）。
- [ ] T014 文件：`docs/customer-onboarding/conversation-config.md`（`x-list-fields`、`whenUnspecified`、鎖定清單）、assistant-cli README、CHANGELOG 草稿說明回答格式改變。
- [ ] T015 發布 `1.0.0-rc.3`；依客戶 runbook 升級 Demo。
- [ ] T016 **Gate C**：Demo 題組 `--repeat 3` 與本機一致；SC-001～SC-006；全 repo 客戶內容檢查；`specs/README.md` 更新狀態。
