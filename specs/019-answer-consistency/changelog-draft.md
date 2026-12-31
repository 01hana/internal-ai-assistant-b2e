# 1.0.0-rc.3 CHANGELOG 草稿（Feature 019）

`node scripts/release.mjs prepare 1.0.0-rc.3` 建立段落後，把以下內容放進該段落。

回答一致性（Feature 019）：回答的資料部分由伺服器排版、寫出期間的起訖日、檢查結論中的數字；沒有提到期間時的預設或詢問；Tool 定義的鎖定清單。新增的設定欄位都是選填，`1.0.0-rc.2` 的客戶設定不需修改。

### 新增

- Tool 輸出 `x-list-fields`：寫在清單上，回答中每筆一行只顯示這些欄位、依此順序；只查到 1 筆時仍顯示全部欄位。
- Capability enum 參數 `periodDates`（`full`／`to_date`）：統計類 Tool 的期間在回答中寫出起訖日；`to_date` 表示本週、本月只算到今天。`dateRange` 參數一律寫出查詢的起訖日。
- 期間參數 `whenUnspecified`：問題沒有提到期間時，`{ "default": "<期間>" }` 直接查該期間，`"ask"` 回覆期間選項（`final.suggestions`），點選後直接查詢、不經過模型。問題有提到期間、或沿用上一題的期間時，以問題為準；`requireOneOf` 的其他條件有值時不套用。
- 公司範圍規則詞彙 `nonTargetPhrases`（選填）：含公司詞但不是查詢對象的說法（例如狀態「廠商待收貨」），判斷範圍時忽略；問題同時限定了其他或不明確的公司時不忽略。
- LLM 選擇 Tool：宣告 `whenUnspecified` 的期間參數，在提供給模型的參數說明中標為非必填並註明由伺服器填入，模型不會因為問題沒講期間而判斷沒有合適的 Tool。
- LLM 選擇 Tool：問題用宣告的說法指名了某個非期間 enum 參數的值（只對應到一個值）時，由伺服器填入該值，與規則式比對一致；audit 記 `valueNamedInQuestion`。
- `assistant lock` 與 `tools/tools.lock.json`：`assistant validate` 把內容不同或被刪除的已鎖定 Tool 定義列為錯誤，未鎖定的列為警告；`assistant lock` 只新增項目，從不改寫。`validate --json` 的結果新增 `warnings`。

### 變更

- 回答格式（所有 Tool 回答）：模型只寫一兩句結論，資料由伺服器依 Tool 輸出的顯示設定排版在結論之後（期間行、各欄位、清單的總數與每筆一行）；同一份資料每次排版相同。結論中出現資料沒有的數字、逐一列出資料或過長時，停止使用模型的輸出，必要時改用伺服器的結論句（audit `grounded_answer_lead_replaced`，只記原因與數字個數）。
- SSE：事件格式不變。結論逐句送出（每句檢查後才送），資料區塊在模型完成後一次送出，所以 Tool 回答會有 2 個以上的 `answer_delta`；所有 `answer_delta` 串起來與 `final.answer` 相同。前端 SDK 不需更新。
- 回答結論的長度上限約 120 字；超過時只保留已送出的句子。
- 結論句以換行結束時，換行與下一句一起送出，伺服器補上的句號不會和已送出的文字衝突（修正偶發的 `GENERATION_OUTPUT_INVALID`）。

### 升級注意

- 依賴「Tool 回答只有一個 `answer_delta`」或完整比對回答文字的整合測試需要更新。
- 期間選項的 `choiceId` 格式為 `period.<訊息 ID>.<序號>`，符合既有的選項 ID 格式；選項只在同一個 session 內有效，其他情況回 409（與選項失效相同）。
- 客戶 repo 建議執行 `assistant lock` 建立鎖定清單，並在 CI 執行 `assistant validate`。
