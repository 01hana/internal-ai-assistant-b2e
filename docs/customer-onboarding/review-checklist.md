# 客戶 AI 助理接入審查檢核表

請搭配已完成的 [`onboarding-spec-template.md`](./onboarding-spec-template.md) 使用本檢核表。任何尚未勾選的阻斷項目都會阻止正式環境啟用。完成本檢核表本身不會變更執行期設定或授予權限。

## 技術來源審查

- [ ] 已記錄 Customer／integration／HostApp 範圍、locale、timezone、負責人及審查日期。
- [ ] 已檢查 OpenAPI、Backend、Frontend client、SDK、Postman、測試、文件及訪談是否可用。
- [ ] 每項技術事實都連結至精確的來源／版本／位置。
- [ ] 互相衝突、缺漏、過時或不確定的事實已標記為 `NEEDS_HUMAN_REVIEW`。
- [ ] 已在相關情境盤點 API operation、參數、body、response、HTTP error 及 application error。
- [ ] 未僅憑欄位、path、sample 或 operation 名稱推斷業務含義。
- [ ] 不含 credential、token、private key、session cookie、真實客戶資料或有效的 `connectorContextRef`。

## 業務語意審查

- [ ] 業務概念與詞彙由客戶擁有，並限定於客戶範圍。
- [ ] 選用的 domain／entity／operation／measure 中繼資料只在有依據時使用。
- [ ] 能力定義描述使用者的業務能力，而非 endpoint。
- [ ] 參數與輸出含義包含來源證據及負責人。
- [ ] `AI_INFERRED` 內容未被視為正式環境權威。
- [ ] 只有 `HUMAN_VERIFIED` 語意會提議用於正式環境能力設計。
- [ ] 不存在跨客戶語意候選池、備援路徑或語意借用。

## 能力設計審查

- [ ] 已記錄 capability key、label、description、kind、active／discoverable 狀態及審查狀態。
- [ ] 已審查 locale、含義、別名、正向範例及負向範例。
- [ ] 必要／選用的標準參數及驗證規則均已明確定義。
- [ ] 可辨識值與可執行值已明確分開。
- [ ] 不支援的值不會被默默轉換、擴大或捨棄。
- [ ] 已定義標準 Assistant 輸出，而非揭露原始客戶回應。
- [ ] 探索中繼資料不會揭露 Tool key、API URL、credential、topology 或 permission 實作。
- [ ] 對話繼承／取代／釐清規則保持在目前已驗證範圍內。
- [ ] 不支援的需求記錄為 backlog，而不是備援執行權威。

## Tool 契約審查

- [ ] 每個 Tool-backed 綁定均參照既有已註冊且已核准的 Tool 契約。
- [ ] 已檢查精確 Tool 版本、啟用狀態、讀寫行為及 schema 相容性。
- [ ] 每個已提供的標準參數都由封閉對應或經審查的語意限制處理。
- [ ] 綁定常數及對應有明確範圍、採宣告式且有來源依據。
- [ ] 綁定中繼資料不含 URL、route、response pointer、credential、script、SQL 或任意指令。
- [ ] Tool Registry、CustomerToolPolicy、輸入驗證、風險、核准、權限、投影及證據仍是權威來源。
- [ ] 未引入第二套 Tool registry 或由 LLM 建立的 Tool／API 契約。

## 客戶端本地對應審查

- [ ] 標準 operation 對應至一個固定且經審查的 method／path。
- [ ] 已明確定義參數對應、回應驗證、擷取、正規化、限制及安全錯誤。
- [ ] Operation 對應符合權威的客戶端本地 manifest schema。
- [ ] 使用者／模型不可能任意選擇 URL、method、path、header 或 response pointer。
- [ ] Credential provider 已註冊，且仍由客戶端本地管理。
- [ ] 憑證更新及撤銷責任仍由客戶端本地管理。
- [ ] 原生憑證絕不進入中央 Backend、接入產物、log、telemetry 或語意設定。
- [ ] 原始客戶回應在中央投影前已限制大小並最小化。

## 權限與安全審查

- [ ] 已記錄必要 role、scope、policy、敏感度及權威來源。
- [ ] 身分及權限輸入僅來自目前已驗證的權威來源。
- [ ] LLM 無法授予權限或繞過 Capability／Tool／permission registry。
- [ ] Connector Runtime 不會取代中央權限權威。
- [ ] 在具體化語意候選項目及查詢綁定前，已強制執行 Customer／integration／HostApp 範圍。
- [ ] 跨客戶碰撞不會揭露其他客戶是否存在、其語意、綁定、資料或錯誤。
- [ ] 知識來源保留 Customer／organization／permission 篩選。
- [ ] 未加入 agent loop、長期記憶、第二套 RAG stack、任意 HTTP 或 LLM Tool 權威。
- [ ] Feature 008–012 權威、公開契約、Gateway、Identity Bridge、Connector 生命週期、Prisma、Tool policy 及權限模型均維持不變。

## 語意評估審查

- [ ] 每項能力都有多種正向改寫語句。
- [ ] 已涵蓋負向及鄰近能力範例。
- [ ] 已涵蓋歧義、缺少參數、無效／衝突及不支援參數案例。
- [ ] 已涵蓋追問繼承及取代案例。
- [ ] 已明確定義預期 intent、capability、標準參數及執行結果。
- [ ] 零執行案例會確認 Tool call 與客戶業務請求皆為零。
- [ ] 已包含跨客戶碰撞／隔離案例，且不使用共享候選池。
- [ ] 驗收不依賴單一特殊語句。

## 正式環境啟用審查

- [ ] 所有阻斷性的人工審查問題皆已由具名負責人解決。
- [ ] 技術、業務、安全及維運負責人已核准各自邊界與日期。
- [ ] 正式環境產物透過其權威的執行期工作流程產生／審查，而非僅依此範本產生。
- [ ] 已附上端對端正向及失敗即關閉驗收證據。
- [ ] Capability／binding 啟用使用精確的已審查版本及已驗證範圍。
- [ ] 客戶端本地部署、憑證生命週期、可觀測性、rollback 及 revocation 均已就緒。
- [ ] 已依啟用、可探索且已授權的集合檢查說明／探索輸出。
- [ ] 沒有尚未解決的 `AI_INFERRED` 或 `NEEDS_HUMAN_REVIEW` 業務語意進入正式環境。
- [ ] 最終啟用核准為明確決策；不會將完成接入文件視為已啟用。

## 審查紀錄

```yaml
reviewRecord:
  customerId: "<customer-id>"
  integrationId: "<integration-id>"
  templateVersionReference: "<commit-or-version>"
  technicalReviewer: "<name-or-team>"
  businessReviewer: "<name-or-team>"
  securityReviewer: "<name-or-team>"
  operationsReviewer: "<name-or-team>"
  reviewDate: "<YYYY-MM-DD>"
  blockingItemsRemaining: true
  productionActivationApproved: false
  evidenceReferences: []
```
