# Implementation Plan: Feature 018 — Conversation Quality

**Spec**: [`spec.md`](./spec.md)　**Design**: [`design.md`](./design.md)　**Branch**: `018-conversation-quality`

## Summary

Phase A 修正核心對話的五類問題與不確定性；Phase B 補上列表類 Tool 需要的核心能力，並以合成客戶與第一個客戶的列表類 Tool 驗證。每批修正後以 `.local-eval --repeat 3` 對客戶題組比對 baseline。

## Technical Context

- 沿用：NestJS 11、Prisma 7、Jest、`.local-eval`（Node ES Module，不進版控）。
- 資料庫：沒有 schema 變更。新的判斷結果寫在現有 audit 事件的 `metadata`。
- LLM：本機與部署環境使用相同的 OpenAI 設定；eval 會實際呼叫模型，費用由使用者帳號負擔。37 題 `--repeat 3` 約 111 則訊息。
- VM 負責程式、typecheck、lint 與不需要 DB 的測試；DB 測試、`local:start`、eval、映像建置由使用者在 Mac 執行。
- 客戶 repo 的設定、題組與文件只寫檔案，不 stage、不寫 commit message。

## Constitution Check

- **C1 可維護架構**：新規則都以 Capability Pack、Tool 定義、manifest 的宣告驅動，沒有客戶專屬程式；每個 Gate 做一次全 repo 檢查，確認沒有客戶內容。
- **C2 測試與隔離**：每個新規則有單元測試（合成客戶），跨客戶的 Tool 與可查詢資料不會出現在另一個客戶的訊息中。
- **C3 Trusted Identity**：身分與權限流程不變；`subjectScope` 只能讓伺服器拒絕，不能放寬權限。
- **C4 API 一致性**：新增欄位全部選填；SSE 事件格式不變。
- **C6 稽核**：新判斷都有原因碼並寫入 audit。

## Phases and Gates

| Phase | 內容 | Gate |
| --- | --- | --- |
| 0 | 登記 018；`.local-eval --repeat`；記錄 baseline | Gate 0：`--repeat 3` 的 baseline 與一致率 |
| A1 | 對象範圍（D2）、期間與無合適 Tool（D3）、比較題（D4） | Gate A1：User Story 1–3 的題目通過 3 次 |
| A2 | 一般用語（D5）、澄清與拒答訊息（D6） | Gate A2：User Story 4–5 的題目通過 |
| A3 | 預設開啟 LLM 選 Tool、`temperature`（D7）；文件 | Gate A3：SC-001、SC-002、SC-004 |
| B1 | 核心擴充：列表摘要（D8）、日期區間參數（D9）、必要條件（D10）、參數對應（D11） | Gate B1：合成客戶的列表 Tool 端到端通過 |
| B2 | 第一個客戶的列表類 Tool（客戶 repo，只寫檔案） | Gate B2：SC-003 |
| C | `1.0.0-rc.2` 發布與客戶部署環境升級 | Gate C：部署環境以 `--target` 跑題組，與本機一致 |

- 每個 Phase 完成後，使用者確認並 commit，才進入下一個 Phase。
- 客戶端需要先確認的事項（識別碼格式、選單權限、資料量等）記錄在客戶 repo。

## Risks

- **LLM 對象範圍判斷不穩**：以 D2 規則層先擋已知詞彙，LLM 層只補專有名稱；`--repeat 3` 檢查一致性。仍不穩時，`unclear` 一律要求澄清（寧可多問一次，不以登入公司的資料代答）。
- **誤擋正常問題**：例如「我們公司」「本公司」被判為其他對象。題組中原本通過的題目必須維持通過。
- **比較期不是上一期**：客戶只有在確認後才宣告 `comparesWith`；未宣告時比較題改為明確拒答並建議分開問。
- **列表 API 回應過大**：Connector 有位元組上限，超過時 fail closed 並請使用者縮小範圍；`requireOneOf` 降低發生機率。
- **eval 費用與時間**：Phase 中途只跑相關題目（`--case`／`--tag`），Gate 時才跑全部 3 次。
