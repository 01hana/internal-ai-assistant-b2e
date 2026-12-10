# 對話品質規則（Feature 018）

Spec：[`specs/018-conversation-quality/`](../../specs/018-conversation-quality/spec.md)。客戶要提供的設定見[對話設定指南](../customer-onboarding/conversation-config.md)。

Feature 018 讓 AI 助理只回答 Tool 真正能回答的問題，並用客戶自己的用語回答；查不到時說明原因與可查詢的資料。可以由規則判斷的部分都在伺服器以確定性規則處理，LLM 只負責「主題對應哪支 Tool」與「問的是不是登入公司」。

## 選 Tool 的流程

`ASSISTANT_LLM_TOOL_SELECTION_ENABLED` 預設為 `true`（只有明確設為 `false` 才改用規則式比對）。LLM 選 Tool 時（`src/query-understanding/llm-tool-selection.service.ts`）依序：

1. **選擇前檢查（不呼叫模型）**：問題的期間、單號、清單需求，若所有可用 Tool 都無法提供，直接拒答。
2. **呼叫模型**：模型回覆 `select`（含 `subjectScope`、`subjectText`、Tool、參數）、`out_of_scope`、`clarify`、`none` 或 `capability_discovery`。格式不符一律拒絕（fail closed），audit 只記錄回覆的欄位名稱。
3. **選擇後檢查**：對象範圍、Tool 是否接受單號、輸出是否有清單、期間與比較、參數來源、input schema、binding，任一不符都不執行 Tool。
4. **公司範圍規則**：客戶的 query-scope 規則在 Tool 執行前再檢查一次（規則層）。

## 判斷規則

| 規則 | 條件 | 結果碼 | 使用者看到 |
| --- | --- | --- | --- |
| 其他對象 | 模型判為 `other`（指名其他公司、廠商、客戶或個人） | `LLM_OUT_OF_SCOPE_SUBJECT` | 拒答：只能查詢登入公司範圍內的資料 |
| 不明對象 | 模型判為 `unclear`；或模型判為登入公司，但抄出的 `subjectText` 出現在問題中、且不是「我們、本公司」等自稱或期間詞 | `LLM_UNCLEAR_SUBJECT` | 澄清：資料以登入公司整體計算 |
| 期間不支援 | 問題提到的期間（昨天、下週、這幾天、下個月…）沒有任何 Capability 提供 | `LLM_UNSUPPORTED_PERIOD` | 拒答 |
| 比較不支援 | 問題提到兩個期間，但沒有 Capability 以 `comparesWith` 宣告這組比較 | `LLM_UNSUPPORTED_COMPARISON` | 拒答，建議分開問 |
| 單筆資料 | 問題含單號類識別碼（英文字母後接至少兩位數字，例如 `SO-10001`、`PO-001`），Tool 沒有可接收識別碼的參數 | `LLM_UNSUPPORTED_RECORD` | 拒答 |
| 清單 | 問題問「哪些、哪幾、列出、清單、明細」，Tool 輸出沒有任何陣列 | `LLM_UNSUPPORTED_LIST` | 拒答 |
| 沒有合適的 Tool | 模型回 `none` | `LLM_NO_MATCH` | 拒答 |
| 選擇失敗 | 模型回覆格式錯誤、逾時，或選擇未通過檢查 | `LLM_SELECTION_FAILED` | 請換個說法 |
| 缺少條件 | Capability 宣告 `requireOneOf`，問題沒有提供其中任何一個 | `MISSING_REQUIRED_FILTER` | 澄清：列出可提供的條件 |
| 資料太多 | 列表 Tool 的上游回應超過筆數或大小上限，或上游總數（`totalPointer`）大於收到的筆數（Connector 回 `CONNECTOR_RESPONSE_TOO_LARGE`） | `tool_failure` | 拒答：請縮小範圍 |

- 期間：`time-range.parser.ts` 能辨識今天、昨天、明天、本週、上週、下週、本月、上個月、下個月、近三個月、這幾天，以及「這週」「周」「禮拜」「星期」等說法。辨識出期間不代表有 Tool 提供它。
- 日期區間：`dateRange` 參數的期間也適用上面的期間規則。模型只選期間，看不到也不能填日期參數；日期由伺服器依 binding 的 `DATE_RANGE` 對應計算。
- 追問：沒有任何上一輪時，「…呢？」不視為追問；只有「那個呢？」這類單純指稱仍要求澄清。
- `LLM_NO_MATCH`、`LLM_UNSUPPORTED_RECORD`、`LLM_UNSUPPORTED_LIST` 會列入「未支援問題」審閱（Feature 013 US5），作為新增 Tool 的依據。

## 回答用語

- Tool 結果投影時（`adapter-result-projector.service.ts`），依 Tool 定義的 `x-label`、`x-value-labels`、`x-format` 產生每個欄位的顯示資訊（`src/tools/tool-field-display.ts`）。
- 列表：清單在 Connector 內摘要（總筆數、依欄位統計、前 N 筆與保留欄位），Core 只收到摘要；生成提示中清單每筆一行，項目欄位使用各自的名稱、值的中文與格式。
- 生成提示以每欄一行「名稱：值 單位（期間）」提供證據，不再給模型 JSON 欄位名稱；ISO 時間轉為台北時間，null 顯示「未提供」。兩個欄位名稱相同時附上欄位路徑。
- 回答串流時，伺服器把仍出現的欄位名稱、代碼與 ISO 時間換成中文與台北時間；可能還沒寫完的英文字或數字會等到下一個字元再送出，已送出的文字不會被改寫。
- 生成情境的 Tool 證據上限為 8 KiB（整體 16 KiB）。

## 拒答與澄清訊息

`src/assistant/answer/assistant-guidance.ts` 統一訊息格式：原因一句、「目前可以查詢：」與每個可用能力一行（名稱與期間，依 Customer、政策與權限過濾，與選 Tool 同一來源），並附上 assistant-experience 的 Quick Reply。沒有任何能力時改為說明向系統管理者申請權限。

套用範圍：公司範圍規則的拒絕與澄清、上表所有結果、非頁面類的澄清。頁面選取類澄清（缺少頁面對象、多筆、指稱不明、對象衝突）與執行 Tool 之後的拒答（工具失敗、證據不足、衝突）維持原訊息。

## Audit

`llm_tool_selection_completed` 的 `metadata` 新增：`subjectScope`、`subjectNamed`（不記錄原文）、`explicitTimeRanges`、`namesRecord`、`asksForList`、`modelOutputKeys`（格式錯誤時只記錄欄位名稱）。`reason` 新增 `UNSUPPORTED_PERIOD`、`UNSUPPORTED_COMPARISON`、`UNSUPPORTED_RECORD`、`UNSUPPORTED_LIST`、`MODEL_OUT_OF_SCOPE_SUBJECT`、`MODEL_UNCLEAR_SUBJECT`；`selectionFailureStage` 新增 `RECORD_IDENTIFIER`、`LIST_OUTPUT`。

## 已知限制

- 一題只呼叫一支 Tool；需要先查清單再查明細的問題不支援。
- Connector 不會自動抓上游的下一頁；分頁的上游只能以 `totalPointer` 確認資料完整，不完整時拒答。
- 列表的日期條件只支援日曆期間；「最近 3 天」「12 月 1 日到 5 日」這類任意區間不支援。
- 依登入者身分解讀同一句話（例如「我們還沒處理的」對不同角色指不同狀態）不支援。
- 以往來對象（例如廠商名稱）作為查詢條件不支援，這類問題會被視為其他對象而拒答。
- 目前使用的 GPT-5 系列模型不支援 `temperature`；一致性依靠上述確定性規則。
