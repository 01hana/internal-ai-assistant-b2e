# 對話設定指南（Feature 018）

客戶資料夾中與對話品質有關的設定。執行期規則見[對話品質規則](../architecture/conversation-quality.md)。以下欄位都是選填，舊設定不需修改；寫好後以 `assistant validate` 檢查。

## 公司範圍規則（query-scope）

在 deploy profile 的 `core` 列出要啟用的規則檔：

```json
"queryScopePolicies": [{ "file": "company-x-company-scope.json", "source": "query-scope/company-scope.v1.json" }]
```

- 本機 `local:start` 與 deploy-kit 交付都會載入，不需手動掛載或設定環境變數。部署時規則檔與 Active Pack 一起放在主機的 `DEMO_CAPABILITY_PACK_DIR`，檔名不可重複。
- 既有主機升級時，`deploy.sh preflight` 會提示在 `core.env` 補上 `ASSISTANT_QUERY_SCOPE_POLICY_PATHS_JSON`。
- `assistant validate` 檢查：來源存在、`applyTo` 的 customer／integration／hostApp 與 profile 相同、指向 Active Pack 中啟用的 binding、不同規則檔的套用對象不重複。
- 詞彙 `vocabulary.nonTargetPhrases`（選填）：含有公司詞、但說的是狀態或角色而不是查詢對象的說法，例如工單狀態「廠商待收貨」。判斷範圍時忽略這些說法；問題同時用了其他或不明確的限定詞（「別家廠商已出貨」「某家廠商待收貨」）時不忽略，仍會拒答或請使用者確認。

## 期間比較（Capability Pack）

Tool 的輸出已包含與上一期的比較時，在 `timeRange` 參數的期間值宣告 `comparesWith`：

```json
{ "value": "this_week", "aliases": ["本週", "這週"], "comparesWith": "last_week" }
```

- 有宣告時，「本週跟上週比」會以本週的 Tool 回答；沒有宣告時會拒答並建議分開問。
- 只在確認上游的比較期確實是上一期時才宣告（最好以上游原始碼或 API 文件確認）。

## 欄位顯示名稱（Tool 定義的輸出 schema）

| 關鍵字 | 用途 | 範例 |
| --- | --- | --- |
| `x-label` | 欄位中文名稱（1–48 字）；沒有時用 `description` | `"x-label": "準時出貨率"` |
| `x-value-labels` | enum 值的中文；鍵必須是該欄位 enum 的值 | `"x-value-labels": { "up": "上升", "down": "下降" }` |
| `x-format` | `datetime`、`date`（轉為台北時間）、`ratio`（0.8 顯示為 80%） | `"x-format": "datetime"` |
| `x-list-fields` | 寫在清單（項目為物件的 array）上：回答中每筆一行只顯示這些欄位，依此順序；未設定時顯示全部欄位。查到只有 1 筆時仍顯示全部欄位 | `"x-list-fields": ["orderNo", "status", "arrivalDate"]` |
| `x-unit` | 單位，顯示在值後面；清單項目內的欄位也適用 | `"x-unit": "%"` |

回答的資料區塊（Feature 019）：清單每筆一行，以該行第一個欄位（`x-list-fields` 的第一個，或項目 `required` 的第一個）的值開頭，例如「2. 廠商待收貨：張數 231，佔比 100 %」，所以請把能代表這一筆的欄位（狀態、單號、名稱）放在第一個；同一個物件底下的欄位（例如一個指標的本期、上期、增減）合併成一行；只寫出期間名稱、與第一行期間重複的欄位（例如「統計期間：本週」）不列出。

建議：

- 用使用者畫面上的名稱，不要用 API 欄位名稱的直譯。
- 每支 Tool 固定一個期間時，把期間寫進名稱，並說清楚口徑，例如「本週（到今天為止）」「上週（週一到週日）」。
- 父層與子層都寫名稱（例如「準時出貨率」與「本週（到今天為止）」），回答會組成「準時出貨率／本週（到今天為止）」。只有子層有名稱時，不同父層的欄位會讀起來一樣。
- Capability 的 `safeLabel` 會出現在拒答訊息的「目前可以查詢」清單，也是模型判斷能力範圍的依據，建議列出主要內容，例如「訂單統計（新增、出貨、退貨、準時出貨率）」。

## Tool 升版

Tool 定義的內容一經 provisioning 就不可修改；加上顯示名稱等任何變更都要提升版本號，並一併更新：provision bundle、deploy profile 的 `connector.operations`、Connector manifest 的 `contractVersion`、Capability Pack 的 binding、query-scope 的 `toolVersion`。provisioning 會把資料庫中同名 Tool 的較低版本視為「已被取代」，保留不動；降版或沒有對應版本仍是衝突。

## 單號與清單類 Tool

- 想讓使用者以單號查詢時，Capability 需要可接收識別碼的參數（`bounded_string`）；沒有時，指名單號的問題一律拒答。
- 想讓使用者問「哪些、列出、明細」時，Tool 的輸出需要包含陣列；只有總數的 Tool 不會用來回答清單問題。

完整範例見 `examples/customer-company-x` 的 `company-x.inventory.reorders`（補貨單清單）。

### Connector：列表摘要（`listSummary`）

上游清單在 Connector 內摘要，Core 只收到摘要。在 manifest operation 的 `response` 加上：

```json
"listSummary": { "itemsPointer": "/data", "maxItems": 10, "fields": ["orderNo", "status", "arrivalDate"],
  "groupCounts": ["status"], "sortBy": { "field": "arrivalDate", "order": "asc" } }
```

| 欄位 | 說明 |
| --- | --- |
| `itemsPointer` | 上游回應中清單的位置（JSON pointer），同時處理 `{ code, data }` 這類外層 |
| `maxItems` | 回傳前幾筆，1–20 |
| `fields` | 每筆保留的欄位；其他欄位（例如備註）不會離開 Connector |
| `groupCounts` | 選填，依欄位統計筆數（字串、整數或布林欄位，最多 20 種值，超過時查詢失敗） |
| `sortBy` | 選填，排序欄位與方向；空值排最後 |
| `totalPointer` | 選填，上游回傳的總筆數欄位（整數，不能在清單內）。上游有分頁時一定要設定，見下方說明 |

規則：

- `validationProfile` 必須是 `FULL_CLOSED_SCHEMA_V1`，`extraction` 為空陣列，不能同時使用 `structuredOutputSchema`。
- 回應 `schema` 中陣列的 `maxItems` 與 `limits.maxItems` 可到 1,000，`limits.maxResponseBytes` 可到 1 MiB（沒有 `listSummary` 的 operation 仍是 100 筆、256 KiB）。同一個回應有多個清單時，可以為每個清單各寫一個 operation（同一個 `path`），各自摘要。
- 上游超過任一上限時，Connector 回 `CONNECTOR_RESPONSE_TOO_LARGE`，AI 助理請使用者縮小範圍，不會只用部分資料回答。
- Connector 回傳的形狀固定為 `totalCount`、`truncated`、`items`，以及每個統計欄位一個 `countsBy<欄位>`（例如 `countsByStatus: [{ "value": "shipped", "count": 9 }]`）。
- 上游分頁：Connector 每次查詢只送一個請求，不會自動抓下一頁。上游有分頁時，請以 `fixedQuery` 把頁面大小設到上限，並設定 `totalPointer`：上游總數大於收到的筆數時，Connector 回 `CONNECTOR_RESPONSE_TOO_LARGE`，不會把一頁資料當成全部。沒有設定 `totalPointer` 時，Connector 無法分辨收到的是不是完整清單。
- 上游外層：單筆物件（沒有 `listSummary`）的 `response` 可以設定 `structuredOutputPointer`（例如 `"/Data"`），輸出從該位置開始，`structuredOutputSchema` 寫外層以內的部分，Tool 的輸出欄位也不帶外層。Result Policy 的深度上限是 4，`Data.清單[i].欄位` 這種形狀需要拿掉外層。改變已部署 Tool 的輸出時要升 Tool 版本。
- 參數改名：`argumentMappings[].name` 是上游的參數名稱，可以與 Tool 參數不同（例如 `arrivalFrom` → `arrival_from`）。

### Tool 定義：列表的輸出

Tool 的 `outputSchema` 描述上面的摘要形狀；`assistant validate` 會指出摘要中沒有的欄位（`TOOL_OUTPUT_NOT_IN_SUMMARY`）。清單項目的欄位可以寫 `x-label`、`x-value-labels`、`x-format`，回答時每筆一行顯示。項目欄位依 `items.required` 的順序顯示，未列入的欄位排在後面（Tool 定義存入資料庫後物件的 key 順序不會保留）。Result Policy 的 `allowedFieldPaths` 列出整個清單（例如 `items`、`countsByStatus`），`limits.maxDepth` 至少 4，`limits.maxItems` 要能容納清單與統計的總筆數。

### Capability Pack：日期區間與必要條件

```json
{ "version": "1", "parameterName": "arrival", "type": "enum", "required": false, "semanticTerms": ["預計到貨日"], "dateRange": true,
  "values": [{ "value": "this_week", "aliases": ["本週", "這週"] }, { "value": "next_week", "aliases": ["下週"] }] }
```

- `dateRange: true` 的參數只能使用日曆期間：`today`、`yesterday`、`tomorrow`、`this_week`、`last_week`、`next_week`、`this_month`、`last_month`、`next_month`。週從週一開始，週與月都是完整期間（不是「到今天為止」），以台北時間計算。
- 模型與規則式比對只選期間；binding 以 `DATE_RANGE` 對應把期間換成日期（`YYYY-MM-DD`），Tool 參數必須是可容納 10 字元的字串：

  ```json
  { "version": "1", "targetArgument": "arrivalFrom", "source": "DATE_RANGE", "parameterName": "arrival", "bound": "start" }
  ```

- 上游把 `YYYY-MM-DD` 當成 UTC 午夜時（台灣的系統常見，會少算或多算一天），在對應加上 `"format": "datetime"`：起日送 `YYYY-MM-DDT00:00:00+08:00`、迄日送 `YYYY-MM-DDT23:59:59+08:00`，Tool 參數要能容納 25 字元。上線前請以實際資料核對：同一期間的上游筆數應與資料中該期間的筆數相同。
- 一個 Capability 可以有多個 `dateRange` 參數（例如出貨日與交貨日），各自宣告可用的期間；問題提到的期間只要其中一個參數提供即可回答。

- Capability 的 `requireOneOf`（至少兩個選填參數）要求至少提供其中一個條件；都沒有時，AI 助理列出這些條件請使用者補充，條件名稱取自各參數 `semanticTerms` 的第一個。清單類 Capability 建議都加上，避免查詢全部資料。
- 期間參數（`timeRange` 或 `dateRange`）可以宣告 `whenUnspecified`，決定問題沒有提到期間時怎麼做（一個 Capability 最多一個參數宣告）：
  - `"whenUnspecified": { "default": "this_week" }`：直接查這個期間，回答的期間行會寫出實際的起訖日。`default` 必須是該參數宣告的期間。
  - `"whenUnspecified": "ask"`：不查詢，回覆「要查詢哪一段期間（出貨日）？可選擇：今天、本週、本月。」並附上這些期間的選項；使用者點選後直接查詢，不再經過模型。至少要宣告兩個期間。
  - 問題提到期間，或接續上一題沿用上一題的期間時，都以問題為準。模型自行填入、問題卻沒有提到的期間，一律改用這裡的宣告。
  - 參數屬於 `requireOneOf` 時，只有其他條件都沒有值才套用；例如問題給了單號，就不會再預設或詢問期間。
