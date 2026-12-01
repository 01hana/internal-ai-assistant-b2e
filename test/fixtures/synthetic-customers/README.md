# 合成客戶（虛構）

這裡與 `examples/customer-company-x/` 的客戶全部是虛構的測試資料，不對應任何真實客戶：

| 客戶 | 位置 | 用途 |
|---|---|---|
| `company-x` | `examples/customer-company-x/` | 完整的客戶 repo 範例（設定檔與 Connector integration），供 `assistant validate`、example connector 驗證與新客戶參考 |
| `company-y` | `company-y/` | 第二個虛構客戶，與 company-x 共用 hostApp `erp-portal`，用於跨客戶隔離測試 |

與核心既有的測試客戶 `customer-a`、`customer-b`（`test/fixtures/capability-packs/` 等）不同，刻意使用 X、Y 以免混淆。業務內容是虛構的，不得由真實客戶的資料改名而來（design D8）。
