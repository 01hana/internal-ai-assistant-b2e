# assistant-cli

在客戶 repo 離線檢查 AI 助理的設定檔。使用的是核心本身的 parser 與規則（編譯時直接帶入核心的純函式，不另寫一份），所以通過 `assistant validate` 的設定，部署後核心也會接受。不連資料庫、不連網路、不載入 Nest。

提供 `validate` 與 `lock`（Feature 019 D5）。

## 用法

```bash
assistant validate [目錄] [--json]
assistant lock [目錄] [--json]
```

- `目錄`：客戶 repo 根目錄（含 `assistant.config.json`），預設為目前目錄。
- 每個錯誤一行：`<檔案>:<JSON pointer> <錯誤碼> <訊息>`，檔案路徑相對於 `目錄`；警告前面加上「警告」，不影響結束代碼。
- `--json`：`validate` 輸出 `{ ok, directory, files, diagnostics[], warnings[] }`；`lock` 輸出 `{ ok, file, added[], changed[], directory, diagnostics[] }`，供 CI 使用。
- 結束代碼：`0` 通過、`1` 有錯誤、`2` 用法錯誤。

### Tool 定義鎖定清單（`tools/tools.lock.json`）

已部署的 Tool 版本不能再改內容，要改就建立新的版本。鎖定清單記錄每個 `<name>@<version>` 定義檔的 SHA-256（以 key 排序、不含空白的 JSON 計算，所以重新排版不影響）。

| 情況 | `assistant validate` |
| --- | --- |
| 已鎖定的定義內容不同 | 錯誤 `TOOL_DEFINITION_CHANGED` |
| 已鎖定的定義檔不見了 | 錯誤 `TOOL_DEFINITION_REMOVED` |
| 定義檔尚未鎖定 | 警告 `TOOL_DEFINITION_UNLOCKED` |
| 沒有鎖定清單 | 警告 `TOOLS_LOCK_MISSING` |

`assistant lock` 只把尚未鎖定的定義加入清單，從不改寫已鎖定的項目；內容已變更的項目會列出並以結束代碼 `1` 結束。建議流程：新增或修改 Tool 版本 → `assistant validate` → `assistant lock` → 把定義檔與鎖定清單一起 commit。

## `assistant.config.json`

```json
{
  "schemaVersion": 1,
  "paths": {
    "capabilityPacks": ["capability-packs/*/*.json"]
  }
}
```

`productVersion`（鎖定的產品版本）可省略。`paths` 下各類檔案都可省略，省略時使用客戶 repo 的標準位置；有寫的 glob 找不到任何檔案時會報 `CONFIG_PATTERN_EMPTY`。

| 類別 | 預設位置 | 檢查 |
|---|---|---|
| `tools` | `tools/*/*.json` | Tool 定義 schema；同名同版本不可重複 |
| `provisionBundles` | `provision/*.json` | bundle schema；引用的 Tool 定義檔存在 |
| `deployProfiles` | `deploy/*/deploy-profile.json` | deploy profile schema；每個環境的交叉檢查（見下） |
| `capabilityPacks` | `capability-packs/*/*.json` | 核心 pack parser；binding 指向的 Tool 名稱與版本有定義檔；binding 與 Tool inputSchema 相容 |
| `queryScope` | `query-scope/*.json` | 核心 query-scope 解析與詞彙編譯 |
| `assistantExperiences` | `assistant-experience/*.json` | 核心體驗設定 parser |
| `connectorManifests` | `connector/manifests/*.json` | `connector-runtime-contract` 的 manifest 驗證與 runtime 的載入檢查 |

每個 `deploy/<環境>/deploy-profile.json` 視為一次交付，與 `prepare-delivery` 組出的內容相同：

- `provision/<環境>.json` 必須存在，context 與 profile 相同，Tool 與 `connector.operations` 相同；
- 每個 Tool 的 `connectorKey` 是 profile 的 `connector.key`；
- `connector.manifestFiles` 的檔名都找得到，且一起載入時沒有重複的 operation；manifest 的 connectorKey、credential profile 與 upstream 都在 profile 中宣告；每個 operation 都在 manifest 中；
- Active Pack 存在、啟用、context 相符，active binding 的 Tool 都在 bundle 中，Pack 之間沒有重複的範圍或能力；
- 體驗設定以這些 Active Pack 做交叉驗證（能力與參數已宣告，且能解析到 active binding）。

## 建置與測試

```bash
npm --prefix packages/assistant-cli run build   # tsc，輸出 dist/
npm run test:assistant-cli                      # 建置後以 node:test 執行
```

建置以 `tsc` 一併編譯 CLI 與它用到的核心純函式（`rootDir` 是 repo 根目錄）。`connector-runtime-contract` 是一般相依套件，不編入 CLI。測試會確認 CLI 執行時不載入 Nest、Prisma 或資料庫 client。
