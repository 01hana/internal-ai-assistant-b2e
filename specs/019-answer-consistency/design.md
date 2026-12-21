# Design: Feature 019 — Answer Consistency

**Spec**: [`spec.md`](./spec.md)

## 現況（2026-12-18，main）

Tool 結果產生回答的流程：`GenerationContextProjectorService` 把 Tool 結果投影成證據（欄位值加上 `fieldMetadata`：中文名稱、值的中文名稱、格式、單位、期間）→ `GroundedGenerationPromptService` 把證據寫成「名稱：值」行交給模型，指示模型「先一兩句結論，再列出細節」→ 模型以串流輸出 → `GroundedCitationStreamRenderer` 邊收邊處理引用與內部用語後送出 → `GroundedAnswerFinalizerService` 做最後檢查。

| 問題 | 原因 |
| --- | --- |
| 1 回答格式不一致 | 資料的呈現完全交給模型；提示只要求「每項一行」，沒有規定列出哪些欄位。 |
| 2 沒有起訖日 | 日期區間由 binding 的 `DATE_RANGE` 對應寫入 Tool 參數（`dateRangeBounds`），起訖日沒有進入證據；統計類 Tool 的期間只有 Tool 定義的 `x-period` 文字。 |
| 3 數字沒有檢查 | Finalizer 只檢查引用格式與控制字元，不檢查內容。 |
| 4 未指定期間 | Capability 的期間參數沒有「未指定時」的宣告；LLM 選 Tool 時由模型自行補上期間或回 `none`。 |
| 5 Tool 內容被修改 | 只有 provisioning（本機與部署）比對資料庫中同版本的內容；客戶資料夾沒有任何紀錄可供 `validate` 比對。 |

## D1 回答 = 模型結論 + 伺服器資料區塊

- 只對 **Tool 證據**生效；只有文件證據的回答維持現行方式。
- 資料區塊由新的純函式 `renderToolEvidence(evidence, fieldMetadata)` 產生，沿用 `tool-field-display.ts` 的 `fieldDisplayLabel`／`fieldDisplayValue` 與 `itemOrder`，輸出固定格式的純文字：
  - 單筆：每個允許的欄位一行「名稱：值 單位」。
  - 清單：第一行「名稱：共 N 筆（只列出前 M 筆）」，之後每筆一行，以「1.」開頭、欄位以「，」分隔。
  - 只有 1 筆的清單（例如以單號查詢清單 Tool）：改用單筆格式，列出該筆所有允許的欄位，不寫「共 1 筆」。
  - 期間（D2）放在資料區塊第一行。
- 每筆顯示的欄位：Tool 定義在清單（array）節點新增選填 `x-list-fields`（欄位名稱陣列，依此順序）；未宣告時顯示全部允許的欄位。`tool-definition.v1` schema 與 `assistant validate` 檢查欄位存在於項目 schema、在 Result Policy 允許範圍內。
- 生成提示改為：只寫一兩句直接回答問題的結論（上限約 120 字），不要列出資料；資料區塊已由系統附上。資料區塊也一併交給模型作為依據。
- 結論句超過上限，或含有條列（看起來像在重列資料）時，改用伺服器結論（D3 的備援句）。

## D2 期間與起訖日

- 日期區間參數：binding 解析時已呼叫 `dateRangeBounds`。把結果（期間代碼、起日、迄日）放進解析結果，Tool 執行後帶入證據的 metadata，不寫進 Tool 參數以外的地方。
- 固定期間的統計 Tool（binding 的條件指定今天、本週、本月）：以同一個 `dateRangeBounds` 計算；「到今天為止」的 Tool（`x-period` 有此標記，或 Capability 宣告）迄日為今天。
- 顯示：「本週（2026-12-14～2026-12-20）」；到今天為止：「本月（2026-12-01～2026-12-18，到今天為止）」。期間名稱沿用 `DATE_RANGE_PERIODS` 的中文名稱。
- 時區固定 Asia/Taipei（與 018 D9 相同）。

## D3 結論句的數字檢查與串流

- **抽出數字**：整數、小數、百分比、千分位、日期（`YYYY-MM-DD`、`YYYY/MM/DD`、`M/D`）。正規化：去千分位、全形轉半形、日期轉 `YYYY-MM-DD`；百分比同時比對 `20` 與 `0.2` 兩種寫法（依欄位 `x-format`）。
- **可接受的值**：本次 Tool 證據中所有欄位的原值與顯示值（含總筆數、統計數字、日期、D2 的起訖日），以及問題原文中出現的數字（例如使用者問「3 天內」）。
- **串流（逐句檢查、逐句送出）**：回答維持 SSE 即時輸出，事件格式不變。模型照常串流產生結論句，伺服器以「一句」為單位暫存：遇到句子結束（「。」「！」「？」「；」或換行）或暫存達上限時，檢查這句的數字，通過即送出，再處理下一句；不含數字的句子同樣寫完即送。第一個字約晚一個短句的時間（預期 0.3～0.8 秒，Gate A 量測），之後一句一句出現。
- **資料區塊**：結論句送完後，伺服器以同樣的 SSE 增量事件逐行送出，照實際速度、不刻意延遲（2026-12-19 決定）。資料區塊由伺服器產生，不需檢查。
- **失敗時**：未通過的那一句不送出，模型其後的輸出也不再使用；已送出的句子都通過檢查，保留不動。若一句都還沒送出，改送伺服器結論，例如單筆「查到 1 筆資料。」、清單「共 N 筆，列出前 M 筆。」、統計「以下是本週（…）的統計。」；之後照常送出資料區塊。audit 事件 `grounded_answer_lead_replaced`（metadata：數字個數、未對上的個數；不含內容）。
- **不檢查的內容**：序號（「1.」）、引用 ID、資料區塊。

## D4 未指定期間

- Capability 的期間參數（`dateRange` 或期間 enum）新增選填 `whenUnspecified`：
  - `{ "default": "<期間代碼>" }`：問題沒有指定期間時使用。
  - `"ask"`：不呼叫 Tool，回覆請使用者選擇，附上該參數提供的期間作為選項。
- 判斷「問題沒有指定期間」：`parseTimeRanges` 沒有辨識出期間，且模型也沒有填這個參數（模型填了不在問題中的期間時，以宣告為準）。
- 選項沿用現有的 Quick Reply／選項機制（Feature 013、016），點選後以宣告的選項重新查詢，不經過 LLM；實作前確認可沿用的事件與 `choiceId` 格式，若需要新的選項型別，記錄在 tasks 並維持 SSE 事件格式不變。
- `requireOneOf`（018 D10）的參數有 `whenUnspecified` 時，視為已有值。
- Capability Pack parser 與 `assistant validate` 檢查：`default` 必須是該參數宣告的期間；`ask` 至少要有兩個期間。

## D5 Tool 定義的鎖定清單

- 客戶資料夾新增 `tools/tools.lock.json`：`{ "version": "1", "tools": { "<name>@<version>": "<sha256>" } }`。雜湊以正規化 JSON（key 排序、不含空白）計算，避免格式化差異誤判。
- `assistant validate`：
  - 清單中有、內容不同 → 錯誤 `TOOL_DEFINITION_CHANGED`，提示提升版本號。
  - Tool 定義有、清單沒有 → 警告 `TOOL_DEFINITION_UNLOCKED`，提示執行 `assistant lock`。
  - 清單有、檔案不存在 → 錯誤（已部署的版本不能刪除定義檔）。
  - 沒有清單檔 → 警告，提示建立。
- `assistant lock`：只新增清單中沒有的項目，從不改寫既有項目。
- `examples/customer-company-x` 建立鎖定清單；客戶 repo 的 README 說明流程。

## D6 相容性與版本

- 新欄位全部選填：Tool 定義 `x-list-fields`、Capability 參數 `whenUnspecified`、客戶資料夾 `tools/tools.lock.json`。
- 回答格式改變（資料區塊由伺服器排版）對所有 Tool 結果生效，CHANGELOG「變更」說明；SSE 事件格式不變，前端 SDK 不需更新。
- 新的 audit 事件類型 `grounded_answer_lead_replaced`；不需要 schema 變更（audit 事件類型為字串）。
- 發布 `1.0.0-rc.3`，以客戶 Demo 驗證；正式版 `1.0.0` 在 019 之後評估。
