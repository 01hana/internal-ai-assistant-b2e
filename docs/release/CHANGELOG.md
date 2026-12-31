# CHANGELOG

產品版本採嚴格 semver，所有 npm 套件與映像共用同一個版本號（相容性規則見 `compatibility.md`）。
每一版的段落由 `node scripts/release.mjs prepare <version>` 建立。

## 1.0.0-rc.4 — 2026-12-31

回答資料區塊的排版改善。客戶設定不需修改；清單項目的欄位可另加 `x-unit`（Tool 內容變更需提升版本）。

### 變更

- 清單每筆以該行第一個欄位的值開頭：「2. 廠商待收貨：張數 231，佔比 100 %」（rc.3 為「2. 狀態 廠商待收貨，張數 231，佔比（%） 100」）。
- 同一個物件底下的欄位合併成一行：「平均完工率：本週 80 %，上週 75 %，增減 5 百分點，趨勢 上升」（rc.3 為每個欄位一行）。
- 只寫出期間名稱、與第一行期間重複的欄位（例如「統計期間：本週」）不再列出。
- 欄位與指標依 output schema 各層 `required` 的順序排列（rc.3 依欄位名稱的字母順序）。只有帶 `x-label` 的欄位才帶順序資訊。

### 新增

- 清單項目的欄位支援 `x-unit`，顯示在值後面。

### 升級注意

- 比對完整回答文字的整合測試需要更新（清單與物件欄位的排版改變）。

## 1.0.0-rc.3 — 2026-12-31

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

## 1.0.0-rc.2 — 2026-12-14

對話品質（Feature 018）：清單類查詢、日期區間、必要條件、公司範圍規則，以及選擇 Tool 與回答格式的改善。新增的設定欄位都是選填，`1.0.0-rc.1` 的客戶設定不需修改。

### 新增

- Connector manifest `listSummary`：上游一次回傳整份清單時，在 Connector 內摘要成總筆數、指定欄位的分組筆數與排序後的前幾筆（最多 20 筆），其他欄位不會離開 Connector。可選 `totalPointer` 對照上游的總筆數，避免把分頁的一頁當成全部。摘要型 operation 的上游回應可到 1 MiB、每個陣列 1,000 筆；超過時回 `CONNECTOR_RESPONSE_TOO_LARGE`，助理請使用者縮小範圍。
- Connector manifest `structuredOutputPointer`：單筆物件的輸出可從上游外層以內開始，讓 Tool 輸出維持在 Result Policy 的 4 層以內。
- 日期區間：Capability 的 enum 參數加上 `dateRange: true`，binding 以 `DATE_RANGE` 對應填入起訖日（Asia/Taipei、週一起算；`format: datetime` 送出當天的第一秒與最後一秒）。一個 Capability 可以有多個日期區間參數（例如出貨日、交貨日）。
- Capability `requireOneOf`：查詢至少需要其中一個條件；都沒有時，助理會請使用者補充，並說明可以用哪些條件。
- Capability `comparesWith`：本期與上期的比較（例如「本週跟上週相比」）。
- 公司範圍規則（query-scope）由 deploy profile 的 `core.queryScopePolicies` 指定，交付目錄與 `deploy.sh preflight` 一併檢查 `ASSISTANT_QUERY_SCOPE_POLICY_PATHS_JSON`。
- Tool 輸出欄位的顯示設定（`x-label`、`x-unit`、`x-value-labels`、`x-format`）也套用到清單內每一筆的欄位；回答使用這些中文名稱與值，不會出現英文欄位名稱或代碼。

### 變更

- LLM 選擇 Tool：
  - Tool 參數一律由伺服器依 binding 寫入；模型把識別值寫在 Tool 參數時，視為對應的標準參數，仍須出現在問題中。
  - 問「有哪些」時只考慮會回傳清單的 Tool。
  - 問題指定的日曆期間，不會交給沒有期間參數的 Tool 回答；依某個日期統計的 Tool，也不回答問另一個日期的問題。
  - 單號、編號不會被當成其他公司；問題中直接出現其他公司名稱時拒答。
  - 選擇 Tool 的提示上限調為 32 KiB。
- 回答格式：清單每筆一行；只列出部分時，以總筆數回答並說明只列出其中幾筆；空值顯示「未提供」。
- 指稱：「目前」只在頁面已選取或對話中已有單筆資料時才指向該筆；問題中寫了單號時，「這張」就指那一筆，不再要求在頁面上選取。

### 開發環境

- `npm run local:start` 不再需要 cloudflared：本機 Gateway 直接讀取這台電腦上的 Identity Bridge JWKS（`GATEWAY_LOCAL_LOOPBACK_JWKS_ENABLED`，只在 `NODE_ENV` 為 development 或 test 時接受，其他環境拒絕啟動）。正式環境仍要求公開 HTTPS 的 JWKS。
- 本機客戶資料夾由 `dev/connector-local/.env` 的 `LOCAL_CUSTOMER_REPO` 指定；核心 repo 不再包含任何客戶的設定，範例為 `examples/customer-company-x/`。

### 升級注意

- 使用 `listSummary` 或 `structuredOutputPointer` 的客戶 Connector，SDK 需要 `1.0.0-rc.2` 以上（`peerDependencies` 改為 `^1.0.0-rc.2`）。
- 啟用公司範圍規則或新增 manifest 時，`deploy.sh preflight` 會指出 `core.env`、`connector.env` 需要更新的值；只更新那幾行，不要重新產生整份 env。
- 已部署的 Tool 定義內容不可修改；輸出或說明有變動時要提升 Tool 版本。

## 1.0.0-rc.1 — 2026-12-02

### 新增

- 1.0.0 的候選版本：Connector SDK、assistant-cli、deploy-kit 與核心服務映像，供第一個客戶 Demo 驗收。