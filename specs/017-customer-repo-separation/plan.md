# Implementation Plan: Feature 017 — Customer Repo Separation

**Spec**: [`spec.md`](./spec.md)　**Design**: [`design.md`](./design.md)　**Branch**: `017-customer-repo-separation`（自 main 分出）

## Summary

讓核心 repo 只保留產品，並以單一版本號發布映像檔與套件（connector-sdk、assistant-cli、deploy-kit、合約套件）到 GitHub Packages。新模搬到獨立 repo `assistant-customer-shinmone`，只依賴已發布產物，Demo 主機切換前後行為一致。順序依 design D10：先在核心 repo 內做出新介面並讓新模改用，再發布、搬出、切換，最後從核心移除新模。

## Technical Context

- 沿用：NestJS 11、Prisma 7、Jest、Docker buildx（amd64，與現在 `build-images.sh` 相同）。
- 不新增建置工具：`assistant-cli` 以 `tsc` 一併編譯它用到的核心純函式（design D5，原規劃的 `tsup` 不再需要）。VM 沒有網路，需要安裝或建置映像的步驟由使用者在 Mac 執行。
- GitHub Packages：使用者以公司組織 Ideaxpress 的成員帳號建立具 `write:packages` 權限的 token，只存在使用者本機（`~/.npmrc`、`docker login`），不進 repo。
- 新模的客戶設定放在既有的 `idx-shinmone-scm-backend` repo 的 `assistant/` 資料夾（公司組織 Ideaxpress 底下）；該 repo 的變更由使用者自行 commit。
- 資料庫：沒有 schema 變更，沒有 migration。
- DB 測試、映像建置、發布、Demo 主機部署都由使用者在 Mac 執行；VM 負責程式、typecheck、lint 與不需要 DB 的測試。

## Constitution Check

- **C1 可維護架構**：客戶差異只存在客戶 repo 的 connector、設定與 provisioning bundle；核心以守門測試確認沒有客戶專屬內容（D12）。
- **C2 測試與隔離**：被移走的新模測試都依 D11 對照表重新落地；跨客戶隔離改用兩個合成客戶（`company-x`、`company-y`），刻意使用相同的 `organizationId`、`actorId`、`hostApp`。
- **C3 Trusted Identity**：Gateway、Identity Bridge、internal JWT 的驗證邏輯不變；新模的 IDX credential provider 只是搬位置。
- **C4 API 一致性**：connector-sdk、integration 進入點、Tool 定義、provisioning bundle、映像入口都納入 semver 相容性政策（D7）。
- **C6 稽核**：不改 audit 行為；Demo 切換的回歸比對包含 audit 事件類型。

## Phases and Gates

| Phase | 內容 | Gate |
| --- | --- | --- |
| 0 | 基線；connector-sdk 公開入口；integration 進入點與基底映像；新模 integration 與其測試改用 SDK（仍在核心 repo） | Gate 0：runtime 全部測試、SDK 邊界架構測試、新模映像用新入口啟動 `/ready` 通過 |
| 1 | Tool 定義、provisioning bundle、deploy profile 的 JSON Schema；通用版 provisioning；deploy-kit 與 `prepare-delivery` | Gate 1：deploy-kit 測試、新模設定資料測試、以新模產生交付目錄、`provision.mjs check` 實際連到本機測試資料庫 |
| 2 | `assistant-cli validate` | Gate 2：以合成客戶與新模現有檔案驗證，故意寫錯時回報正確 |
| 3 | 合成客戶 fixture 與 `examples/customer-company-x`；`seed.ts` 移除新模 Tool；核心測試改用合成客戶；D11 中「核心合成客戶測試」的改寫；本機開發工具改用合成客戶 | Gate 3：全套測試、跨客戶隔離測試、`examples/customer-company-x` 只用 tarball 建置成功 |
| 4 | 發布流程、相容性政策、CHANGELOG；發布 `1.0.0-rc.1`（正式版 `1.0.0` 延後，見 tasks T028） | Gate 4：乾淨環境只用 GitHub 帳號取得全部產物 |
| 5 | 建立新模 repo；Demo 主機切換與回歸比對；從核心移除新模；守門測試；文件 | Gate 5：spec 的 SC-001～SC-005 |

- Phase 0、1、2、4、5 各不超過 5 個實作 task，一次完成。
- **Phase 3 程式量很大**（約 18 支核心測試改 fixture，加上約 2,000 行新模測試改寫為合成客戶版本），分為 3A／3B／3C 三批，每批完成後由使用者確認再進行下一批。
- 每個 Phase 完成後，使用者確認並 commit，才進入下一個 Phase。

## Risks

- **SDK 介面不夠用**：搬遷 connector 測試時若需要更多內部模組，就補進 SDK 的公開入口，不得在客戶程式中引用 runtime 內部檔案。Phase 0 先讓新模在核心 repo 內只用 SDK，提早暴露缺漏。
- **SDK 在容器內重複載入**：integration 的 `node_modules` 若帶了一份自己的 SDK，Nest 與 registry 會有兩份實例。以 `peerDependency` 加上 `--omit=peer` 處理，Gate 0 檢查容器內只有一份。
- **CLI 共用 Nest service 的規則**：已把 CLI 需要的規則抽成純函式，Nest service 只包一層（design D5）；CLI 測試確認執行期不載入 Nest 與 Prisma。
- **測試改寫造成覆蓋率下降**：以 D11 為準，逐支記錄原本的 `it` 對應到新測試或 018 eval；Gate 3 檢查沒有遺漏。
- **Demo 主機切換**：Tool 名稱、版本與政策不變，provisioning `check` 必須回報無變更；保留舊映像 tar，可用 rollout 回復。
- **轉移到公司 GitHub**：套件與映像的位置會改變。名稱集中在一個設定（release 腳本與客戶 repo 的 `.npmrc`、`assistant.config.json`），轉移時只改這些地方。
- **過渡期沒有新模本機環境**：018 完成前，新模的完整驗證只能靠 Demo 主機，寫在新模 repo 的 README。
