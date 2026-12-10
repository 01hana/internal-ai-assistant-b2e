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
