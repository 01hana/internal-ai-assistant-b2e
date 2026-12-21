# Implementation Plan: Feature 019 — Answer Consistency

**Spec**: [`spec.md`](./spec.md)　**Design**: [`design.md`](./design.md)　**Branch**: `019-answer-consistency`

## Summary

Phase A 讓回答的資料部分由伺服器排版、寫出期間起訖日，並檢查模型結論句中的數字；Phase B 處理未指定期間與 `assistant validate` 的鎖定清單；Phase C 更新客戶設定、發布 `1.0.0-rc.3` 並以客戶 Demo 驗證。每個 Gate 以 `.local-eval --repeat 3` 對客戶題組比對 baseline。

## Technical Context

- 沿用：NestJS 11、Prisma 7、Jest、`.local-eval`（不進版控）。
- 資料庫：沒有 schema 變更；新的 audit 事件類型寫入既有資料表。
- LLM：生成只寫結論句，輸出變短；選 Tool 不變。
- VM 負責程式、typecheck、lint 與不需要 DB 的測試；DB 測試、`local:start`、eval、畫面檢查、發布與部署由使用者在 Mac 執行。
- 客戶 repo 的設定、題組與文件只寫檔案，不 stage、不寫 commit message。

## Constitution Check

- **C1 可維護架構**：排版、期間、未指定期間都由 Tool 定義與 Capability Pack 的宣告驅動，沒有客戶專屬程式；每個 Gate 做一次全 repo 檢查。
- **C2 測試與隔離**：排版與數字檢查為純函式，以合成客戶的資料做單元測試；跨客戶資料不會出現在另一個客戶的回答中。
- **C3 Trusted Identity**：身分與權限流程不變；資料區塊只使用投影後允許的欄位。
- **C4 API 一致性**：新增欄位全部選填；SSE 事件格式不變。
- **C6 稽核**：結論句被替換、未指定期間的處理都有原因碼並寫入 audit。

## Phases and Gates

| Phase | 內容 | Gate |
| --- | --- | --- |
| 0 | 登記 019；以 `--repeat 3` 建立 baseline | Gate 0：baseline 與一致率 |
| A | D1 伺服器排版、D2 期間起訖日、D3 數字檢查與串流 | Gate A：單元測試；題組 `--repeat 3` 失敗 0；本機畫面檢查單筆與清單各 2 題（SC-002） |
| B | D4 未指定期間、D5 鎖定清單 | Gate B：單元測試；`assistant validate` 的鎖定案例（SC-005） |
| C | 客戶設定（`whenUnspecified`、`x-list-fields`、鎖定清單）、文件、發布 `1.0.0-rc.3`、升級客戶 Demo | Gate C：Demo 題組 `--repeat 3` 與本機一致；SC-001～SC-006 |

## Risks

- **結論句與資料區塊重複或矛盾**：提示改為只寫結論；結論句過長或像清單時改用伺服器結論。Gate A 以畫面檢查確認。
- **數字檢查誤判**（例如問題中的數字、換算後的百分比）：可接受的值包含問題原文的數字與顯示值；Gate A 記錄每次替換並說明原因，誤判必須修正。
- **第一個字出現較晚**：結論句逐句暫存、檢查後送出（預期晚 0.3～0.8 秒），維持 SSE 即時輸出。Gate A 記錄第一個字與完成的時間，與 baseline 比較。
- **回答變得制式**：清單以 `x-list-fields` 精簡每筆欄位；單筆保留完整欄位，作為一致性的代價。
