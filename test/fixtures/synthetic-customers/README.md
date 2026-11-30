# 合成客戶（虛構）

這個目錄中的客戶全部是虛構的測試資料，不對應任何真實客戶：

| 客戶 | 用途 |
|---|---|
| `company-x` | 以客戶 repo 的格式整理的完整設定（Tool、bundle、deploy profile、Pack、query-scope、體驗設定、Connector manifest），供 `assistant validate` 與 example connector 使用 |
| `company-y` | 第二個虛構客戶，用於跨客戶隔離測試 |

與核心既有的測試客戶 `customer-a`、`customer-b`（`test/fixtures/capability-packs/` 等）不同，刻意使用 X、Y 以免混淆。業務內容是虛構的，不得由真實客戶的資料改名而來（design D8）。
