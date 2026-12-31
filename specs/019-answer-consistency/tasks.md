# Tasks: Feature 019 — Answer Consistency

**Spec**: [`spec.md`](./spec.md)　**Design**: [`design.md`](./design.md)　**Plan**: [`plan.md`](./plan.md)
**Status**: 進行中

客戶端的對應工作（題組、Tool 定義、Capability Pack）記錄在客戶 repo，本檔只列核心的工作與 Gate 結果。

## Phase 0 — 基線

- [x] T001 `specs/README.md` 登記 019；`.specify/feature.json` 指向 019。
- [x] T002 **Gate 0**（使用者於 Mac）：`local:start` 後以客戶題組執行 `--repeat 3`，存成 019 的 baseline；記錄通過、已知問題、一致率與每題回應時間。
  - 參考（2026-12-18，穩定性修正後）：通過 28、失敗 1、已知問題 5，一致 30/34。唯一的失敗是 eval 工具沿用過期的 Connector 綁定（已修正 eval 工具），不是產品問題。

**Gate 0 結果（2026-12-21，使用者於 Mac）**：客戶題組 34 題 `--repeat 3`，環境錯誤 0：通過 27、失敗 2、已知問題 5；一致 29/34。已存成客戶題組的 `baselines/local.json`。每則訊息完成時間中位數 3.4 秒、P90 4.7 秒（108 則）。
- 2 題失敗都是三次中有一兩次模型回「沒有合適的資料」（`none`，屬刻意的決定，不重選）：工令號查詢（2/3）、本月完工率（1/3）。兩題在 2026-12-18 都是 3/3 通過，log 沒有選 Tool 失敗紀錄，判斷為模型偶發；記錄為觀察項目，019 不處理，Gate A 再比較。
- 其他公司名稱：三次都拒絕（澄清或拒答兩種說法都符合預期），沒有以自己公司的資料回答。
- Connector 綁定過期的偶發失敗已不再出現。

## Phase A — 伺服器排版、期間、數字檢查

- [x] T003 D1 `renderToolEvidence`：單筆、清單、只有 1 筆的清單（改用單筆格式）、空清單、期間行；沿用 `tool-field-display`。純函式測試（合成客戶）：相同輸入逐字相同、只含允許的欄位、`itemOrder` 順序。
  - T003（2026-12-21，VM）：`src/assistant/generation/tool-evidence-renderer.ts`。期間行在最前；純量欄位依證據順序「名稱：值 單位（期間）」；摘要清單（`totalCount`、`truncated`、清單）合併成「名稱：共 N 單位（只列出前 M 單位）」加每筆一行；只有 1 筆時改用單筆格式（每欄一行）；空的摘要清單寫「共 0」，空的一般清單寫「（無）」；同名欄位附上路徑區分。測試 6 項（合成資料）：摘要清單、單筆、空清單、純量與一般清單、物件欄位順序不同仍輸出相同、只輸出投影後的欄位。尚未接入回答流程（T007）。
- [x] T004 D1 `x-list-fields`：`tool-definition.v1` schema、`assistant validate`（欄位存在、在 Result Policy 範圍內）、投影時保留設定。
  - T004（2026-12-21，VM）：`tool-field-display` 檢查 `x-list-fields`（只能用於項目為物件的清單、1–64 個不重複且存在於項目欄位的名稱），`toolFieldDisplay` 產生 `listFields`；`assistant validate` 經由同一個檢查回報 `TOOL_DISPLAY_INVALID`（`tool-definition.v1` schema 對輸出欄位的關鍵字本來就不設限，不需修改）。Result Policy 以整個清單為單位允許（`allowedFieldPaths` 列出清單），項目欄位都在範圍內，故不另做檢查；投影後不存在的欄位，排版時略過。證據正規化接受並驗證 `listFields`。排版：每筆一行只顯示這些欄位、依此順序；只有 1 筆時仍顯示全部。文件：`conversation-config.md`。測試：tool-field-display（`listFields` 與 5 種錯誤）、排版（清單欄位與單筆）、正規化（保留與 3 種錯誤）、assistant-cli 2 個案例；核心單元 1,510 通過、assistant-cli 41 通過。
- [x] T005 D2 期間起訖日：binding 解析結果帶出 `dateRangeBounds`；固定期間統計 Tool 的起訖日（含「到今天為止」）；證據 metadata 與資料區塊第一行。
  - T005（2026-12-21，VM）：起訖日以 `QueryPeriodV1`（`term`、`label`、`start`、`end`、`toDate`）在 binding 解析時算出（`queryPeriod`），掛在 Tool 候選上，經規劃（`normalizePlannedPeriods`）、執行計畫、取數（`plannedPeriods`）、證據正規化（`validatePeriods`）進到 `GroundedToolEvidence.periods`；投影器以 `formatPeriod` 產生期間行（例：「出貨日：本週（2026-12-14～2026-12-20）」、「…，到今天為止）」、單日只寫一天），放在資料區塊第一行，也帶進提示。固定期間統計 Tool 在 enum 參數宣告 `periodDates: 'full'|'to_date'`（不可與 `dateRange` 同用）；`dateRange` 參數一律是完整起訖。測試：capability-date-range-filters（`queryPeriod`、候選帶期間、`periodDates` 解析與拒絕）、正規化（`periods`）、投影器（`formatPeriod`）。
- [x] T006 D3 數字抽取與比對（純函式）：整數、小數、百分比、千分位、日期格式；可接受的值含顯示值、D2 起訖日與問題原文的數字。
  - T006（2026-12-21，VM）：`src/assistant/generation/answer-number-check.ts`：`numbersIn`（整數、小數、百分比、千分位、日期；略過回答自己加的來源編號〔1〕）、`acceptedNumbers`（資料顯示值、期間起訖日、問題原文）、`unsupportedNumbers`。單元測試 `answer-number-check.spec.ts`。
- [x] T007 D1／D3 生成流程：提示改為只寫結論；結論句逐句暫存、檢查、送出（SSE 即時輸出）；某句未通過時停止使用模型輸出，尚未送出任何句子時改送伺服器結論；超長或像清單時同樣處理；之後逐行送出資料區塊；audit `grounded_answer_lead_replaced`。測試：SSE 事件格式不變、逐句送出的順序、未通過的句子不出現在任何事件中。
  - T007（2026-12-21，VM）：有 Tool 證據時提示加上「只寫 1～2 句、100 字內的結論，不列清單，數字只能來自資料」。`ToolAnswerComposer`（`tool-answer-composer.ts`）接在引用轉換之後：模型文字逐句（以。！？；，與換行切分，句尾逗號先留住）檢查後即時送出；遇到像清單的行、超過 160 字、或含資料沒有的數字就停用模型輸出，若尚未送出任何句子改用伺服器結論「以下是查詢結果。」。模型結束後，資料區塊（`renderToolEvidence`）與來源行一次送出（實際速度，不加延遲），所以有 Tool 的回答會多一個 `answer_delta`；`final` 與所有 delta 串起來逐字相同，SSE 事件格式不變。替換時寫 audit `grounded_answer_lead_replaced`（只記原因與數字個數）。合約測試 5 個檔案、整合測試 9 個檔案配合新版面更新（答案多出資料區塊、Tool 回答 2 個 delta、測試用的模型輸出改成以逗號結尾的句子才會即時送出）。另外整合測試 `feature010-grounded-bundle-leak` 與 e2e `non-functional` 的 Connector 失敗改為每次都失敗（9a41544 加入暫時性失敗重試一次後，只失敗一次會被重試成功）；`feature012-acceptance` 的先前回答改用資料本身為 100 的情況（結論句的數字必須來自資料）。驗證：核心單元 1,530 通過／3 略過；合約 243 通過／42 略過；typecheck（root、spec）通過；lint 通過；assistant-cli 通過。
- [x] T008 **Gate A**（使用者於 Mac）：核心測試；題組 `--repeat 3`；本機畫面檢查單筆與清單各 2 題、連續問兩次資料區塊相同；記錄結論句替換次數與原因、第一個字與完成的時間。
  - Gate A 第 1 輪（2026-12-21，使用者於 Mac）：題組 41 題 `--repeat 3`（新增 7 題）：通過 35、失敗 1、已知問題 5、環境錯誤 0；與 baseline 比較變好 1、變差 0；一致 37/41。每則訊息完成時間中位數 3.2 秒、P90 3.7 秒（Gate 0：3.4／4.7 秒）；Tool 回答 85 則，結論句改用伺服器句 0 則。失敗的 q13（工令 W123）2/3 次模型回答沒有合適的 Tool，與 Gate 0 相同。畫面檢查發現 2 個排版問題，已修正：(1) 摘要清單另有 `countsBy<欄位>` 時，總數沒有接到 `items` 清單的標題（顯示成「只列出前 8 張：是」「工單：共 8 張」），且只有 1 個狀態時被當成單筆顯示；改為 `items` 的標題寫「共 N 張（只列出前 M 張）」，各狀態張數寫成一行（例：「各狀態張數：廠商待收貨 65 張」）。(2) 結論句逐一寫出 8 張單號；改為一個子句寫到清單中 3 筆以上的紀錄時停止使用模型輸出，提示也明講不要逐一寫出單號，結論上限由 160 字改為 120 字。另發現「本週出貨了哪些單？」以工單的出貨日欄位查詢，與首頁「本週出貨數」（本週建立且狀態為供應商已出貨）定義不同，屬客戶設定，於 Phase C 處理。
  - Gate A 第 2 輪（2026-12-21，使用者於 Mac，排版修正後）：核心整合測試 547 通過、0 失敗（含需要資料庫的 4 個檔案）；assistant-cli、local-assistant、deploy-kit 通過。題組 41 題 `--repeat 3`：通過 34、失敗 1、已知問題 6、環境錯誤 0；與 baseline 比較變好 2（q13、l3）、變差 1（q09）；一致 39/41。中位數 3.2 秒、P90 3.8 秒；Tool 回答 91 則，結論句改用伺服器句 0 則。q09（OS123 還有幾桶沒完工）1/3 次模型沒有選 Tool，屬 Tool 選擇的不穩定（與 Gate 0 的 q13 同類），不是排版或數字檢查造成。清單回答確認為「工單（依交貨日排序）：共 66 張（只列出前 8 張）」，各狀態張數一行，結論句不再列出單號。**Gate A 通過。**

## Phase B — 未指定期間、鎖定清單

- [x] T009 D4 `whenUnspecified`：Capability Pack 型別、parser、`assistant validate`；LLM 選 Tool 與規則式比對都套用；`requireOneOf` 視為已有值；audit 原因碼。
  - T009（2026-12-21，VM）：期間參數（`timeRange` 或 `dateRange`）新增選填 `whenUnspecified`：`{ "default": "<期間>" }` 或 `"ask"`；parser 檢查 default 必須是宣告的期間、ask 至少兩個期間、一個 Capability 最多一個參數宣告（`assistant validate` 沿用同一 parser）。判斷邏輯在 `capability-when-unspecified.ts`：參數已有值、或屬於 `requireOneOf` 且其他條件有值時不套用（問題給了單號就不預設期間）。規則式：參數解析在其他參數都有效後套用，預設值不計入文字比對的訊號；必填的期間參數有宣告時不再列為缺少。LLM 選 Tool：問題沒有期間時，模型填的期間除非與上一題相同，一律改用宣告；改了期間後依 binding 改選該期間的 Tool（每個期間各自綁定一個 Tool 的情況）；audit `llm_tool_selection_completed` 記 `periodDefaulted`，詢問時 reason 為 `PERIOD_UNSPECIFIED`。`requireOneOf` 的參數有預設值時即滿足條件。測試：`capability-when-unspecified.spec.ts`（parser 9 種、套用規則、規則式解析）、`llm-tool-selection-when-unspecified.spec.ts`（預設並改選 Tool、問題有期間與沿用上一題、詢問）。
- [x] T010 D4 `ask`：沿用既有選項機制回覆期間選項，點選後不經 LLM 直接查詢；若需新增選項型別，記錄決策並維持 SSE 事件格式。
  - T010（2026-12-21，VM）：沿用 Feature 013 的 `suggestions` 與 `choiceId`，不新增事件或選項型別，SSE 格式不變。結果型別新增 `NEEDS_CLARIFICATION` / `PERIOD_UNSPECIFIED`（含其他已驗證的參數與期間選項）。釐清問題「要查詢哪一段期間（<參數名稱>）？可選擇：今天、本週、本月。」，`final.suggestions` 為各期間，ID 為 `period.<助理訊息 ID>.<序號>`（符合既有 choiceId 格式）；完整查詢（Capability 與參數）存在該釐清問題的 metadata，前端只送回 ID。點選時確認訊息屬於同一個 Customer 與 session、序號存在，再以 `acceptsDeclared` 檢查目前的權限，之後走 declared 路徑（不經 LLM），使用者訊息記為期間名稱，audit `period_choice_selected`。其他 session、未知序號或訊息一律 409（與既有選項失效相同）。測試：`synthetic-period-dashboard-http.contract.spec.ts` 2 項（詢問、點選後只查該期間且不呼叫選 Tool 模型；其他 session 與未知 ID 為 409）。
- [x] T011 D5 鎖定清單：正規化雜湊、`assistant validate` 的四種情況、`assistant lock` 只新增；`examples/customer-company-x` 建立清單；文件。
  - T011（2026-12-21，VM）：`packages/assistant-cli/src/tools-lock.ts`：雜湊為 key 排序、不含空白的 JSON 的 SHA-256；`assistant validate` 內容不同為錯誤 `TOOL_DEFINITION_CHANGED`、已鎖定的定義檔不見為錯誤 `TOOL_DEFINITION_REMOVED`、未鎖定為警告 `TOOL_DEFINITION_UNLOCKED`、沒有清單為警告 `TOOLS_LOCK_MISSING`、格式錯誤為 `TOOLS_LOCK_INVALID`。報告新增 `warnings`（不影響通過與否）。`assistant lock` 只新增，內容已變更的項目列出並以結束代碼 1 結束，從不改寫。`examples/customer-company-x/tools/tools.lock.json` 已建立；文件：assistant-cli README、company-x README、`conversation-config.md`（`whenUnspecified`）。測試：assistant-cli 新增 5 項（46 通過）。
- [x] T012 **Gate B**：單元與 CLI 測試；以範例客戶示範修改已鎖定的 Tool 後 validate 失敗、還原後通過。
  - Gate B（2026-12-24，使用者於 Mac）：核心單元、合約通過；整合測試第 1 輪 14 個失敗皆為逾時與資料庫連線忙碌（準備階段超過 5 秒、無法開始 transaction、503），以 `--maxWorkers=2` 重跑 547 通過、0 失敗（含需要資料庫的 4 個檔案）；e2e 29 通過、1 略過；assistant-cli 通過。修改已鎖定 Tool 後 validate 失敗、還原後通過，由 assistant-cli 的自動測試驗證（`TOOL_DEFINITION_CHANGED`、重新排版不誤報、`TOOL_DEFINITION_REMOVED`、未鎖定與沒有清單為警告、`assistant lock` 只新增），未另做手動示範。客戶題組不需重跑：Shinmone 設定尚未宣告 `whenUnspecified`，行為不變。**Gate B 通過。**

## Phase C — 客戶設定、發布、Demo

- [ ] T013 客戶 repo（只寫檔案）：Capability 宣告 `whenUnspecified`、清單 Tool 宣告 `x-list-fields`（Tool 內容變更需提升版本）、建立鎖定清單；題組更新預期（原已知問題的未指定期間題目）。
  - T013 進行中（2026-12-24，VM，Shinmone repo 只寫檔案）：使用者決定：「出貨了」= 狀態篩選（新模待收貨，與首頁「本週出貨數」的狀態相同）、KPI 預設本週、狀態分布先詢問、工單清單每筆 6 個欄位。工單清單 Tool `1.1.0`（`status` 輸入、`x-list-fields`）與 manifest operation `1.1.0`（`status` → `Status`；manifest schema 不支援 enum，由 Tool 檢查值）；Capability Pack `1.3.0`（KPI `whenUnspecified: { default: this_week }`、狀態分布 `ask`、兩者 `periodDates: to_date`；狀態分布的期間詞改以「建立時間」為首；工單清單新增 `status` 參數並列入 `requireOneOf`，binding `1.1.0`）；deploy profile、provision、query-scope 改指向新版本；`tools/tools.lock.json` 17 項；設定測試與 Connector 測試補上；題組 q07（改為詢問期間）、q15（取消已知問題）、新增 p1（KPI 沒有期間）。`assistant validate`（核心建置）通過。
  - 本機題組第 1 輪（2026-12-24，使用者於 Mac）：42 題 `--repeat 3`：通過 36、失敗 2、已知問題 4；變好 2（q07、q13）、變差 0；一致 39/42；中位數 3.2 秒、P90 3.5 秒；Tool 回答 87 則，結論句改用伺服器句 0 則。q07 詢問期間與 p1 KPI 預設本週皆 3 次通過。發現與處理：(1) q15 被公司範圍規則拒答（「廠商已出貨」的「廠商」被當成查詢對象）→ 核心新增詞彙 `nonTargetPhrases`，Shinmone 設定列入含「廠商」的狀態說法；(2)「本週出貨了哪些單」3 次中只有 2 次帶上狀態（模型有時沒填）→ LLM 選 Tool 時，問題以宣告的說法指名了非期間 enum 值就由伺服器填入，與規則式一致；(3) l3 1 次 `error`：結論句以換行結尾時，伺服器補句號與已送出的換行衝突（`GENERATION_OUTPUT_INVALID`）→ 換行改為與下一句一起送出（從程式推斷的原因，無法取得該次的模型輸出）。
  - 畫面檢查（2026-12-31，使用者於本機）：12/31 上午所有問題失敗，原因是 OpenAI 帳號點數用完（`credit_balance_exhausted`），與程式無關；儲值後「現在各階段各有幾張單？」詢問期間、點「本週」後直接查詢正常。「完工率是多少？」一次被模型判斷為沒有合適的 Tool（題組 p1 3 次通過，屬模型不穩定）→ 提供給模型的期間參數若宣告 `whenUnspecified`，改標為非必填並註明由伺服器填入。另修正測試資料中 2026-12-31 到期的固定日期（action draft 等合約測試從 12/31 起失敗，與 019 無關），改為 2099-12-31。
  - 本機題組第 2 輪（2026-12-31，使用者於 Mac，發布前）：42 題 `--repeat 3`：通過 36、失敗 2、已知問題 4；變好 2（q15、l3）、變差 0；中位數 2.9 秒、P90 3.3 秒；Tool 回答 92 則，結論句改用伺服器句 0 則。p1、q15、v4 皆 3 次一致。q07 只有 1/3（模型改選工單清單或判斷沒有合適的 Tool；工單清單 1.1.0 的說明也提到狀態與各狀態張數）→ Shinmone Pack 1.3.0（尚未部署）的狀態分布名稱改為「工單狀態分布（現在各階段各有幾張單；依建立時間）」，重跑 q07 `--repeat 5` 全部通過。q13 1/3 與 Gate 0 相同（模型選 Tool 的不穩定）。
  - Gate A 發現：「本週出貨了哪些單？」目前以工單的出貨日欄位查詢，首頁「本週出貨數」是本週建立且狀態為供應商已出貨；決定其中一種定義（改用狀態篩選，或欄位標為預定出貨日）。
- [ ] T014 文件：`docs/customer-onboarding/conversation-config.md`（`x-list-fields`、`whenUnspecified`、鎖定清單）、assistant-cli README、CHANGELOG 草稿說明回答格式改變。
  - T014（2026-12-24，VM）：`conversation-config.md`（`x-list-fields`、`whenUnspecified`）、assistant-cli README（`lock`）已於 Phase A、B 完成；CHANGELOG 草稿在 `changelog-draft.md`，發布時放進 `release.mjs prepare` 建立的段落。
- [ ] T015 發布 `1.0.0-rc.3`；依客戶 runbook 升級 Demo。
  - rc.3 已發布並升級 Demo（2026-12-31）。使用者比較 rc.2 與 rc.3 同一題（狀態分布）的回答，rc.3 的資料區塊較雜亂（每個欄位都寫「名稱 值」、與期間行重複的「統計期間」、KPI 每個指標 5 行）→ 決定核心與 Shinmone 一起改，發布 rc.4：核心清單每筆以第一個欄位的值開頭、同一物件的欄位合併成一行、略過只重複期間名稱的欄位、清單項目支援 `x-unit`；Shinmone 狀態分布 Tool 1.0.2（「佔比」加上 `x-unit: %`）、Pack 1.4.0、manifest operation 1.0.2、鎖定清單 20 項。CHANGELOG 草稿在 `changelog-draft.md`。
- [ ] T016 **Gate C**：Demo 題組 `--repeat 3` 與本機一致；SC-001～SC-006；全 repo 客戶內容檢查；`specs/README.md` 更新狀態。
