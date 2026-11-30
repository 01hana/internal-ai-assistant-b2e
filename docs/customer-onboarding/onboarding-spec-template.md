# 客戶 AI 助理接入規格範本

## 目的與權威邊界

本文件是接入新客戶整合時使用、與特定客戶無關的資訊模型。每次接入時請複製本文件、替換所有 placeholder、附上證據，並保留尚未解決的項目以供人工審查。

本範本是接入標準作業程序（SOP），不是執行期載入器 schema、部署 manifest、正式環境 Capability Pack、ToolDefinition、CustomerToolPolicy 或權限來源。既有 Feature 008–012 規格及執行期契約仍是權威來源。若本範本與權威功能規格或已實作且通過驗證的契約衝突，請停止並要求人工審查，不得在此變更執行期權威。

本範本只允許使用以下審查狀態詞彙：

| 狀態 | 含義 |
| --- | --- |
| `AUTO_EXTRACTED` | 直接從已識別的技術來源擷取；尚未取得業務核准。 |
| `AI_INFERRED` | AI 根據證據提出；絕不是正式環境權威。 |
| `HUMAN_VERIFIED` | 已由負責人針對所述範圍與日期審查並核准。 |
| `NEEDS_HUMAN_REVIEW` | 權威不足或互相衝突；需要語意時會阻止正式環境使用。 |
| `UNSUPPORTED` | 提議的能力或目前執行期刻意不支援。 |
| `DEPRECATED` | 為可追溯性保留，但不供新用途使用。 |

> `AI_INFERRED` 不等於正式環境權威。只有經人工驗證的業務語意才能進入正式環境能力設計。

## 客戶整合資料

```yaml
customerIntegrationProfile:
  customerId: "<客戶-id>"
  displayName: "<顯示名稱>"
  integrationId: "<整合-id>"
  hostApps: []
  locale: "<語系>"
  timezone: "<IANA-時區>"
  sourceAvailability:
    openApi: false
    backendSource: false
    frontendSource: false
    otherDocumentation: false
  owners:
    technicalOwner: "<姓名或團隊>"
    businessOwner: "<姓名或團隊>"
  reviewDate: "<YYYY-MM-DD>"
  reviewStatus: NEEDS_HUMAN_REVIEW
```

`customerId`、`integrationId` 及 `hostApps` 用來記錄預定的接入範圍。它們絕不會覆寫執行期已驗證的請求身分、啟用中的 integration 或 HostApp 範圍。

## 來源權威

分別記錄每個來源。來源可以確認技術事實，但不一定能確認業務含義。相較於籠統描述，應優先記錄精確的檔案、commit、版本、URL 識別、collection 版本、測試名稱或訪談紀錄。

| 來源 ID | 類型 | 位置／版本 | 可支持的事實 | 負責人 | 擷取日期 | 審查狀態 | 備註／衝突 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `<來源-id>` | `OpenAPI / Swagger`／`Backend 原始碼`／`Frontend API client`／`SDK`／`Postman Collection`／`整合測試`／`既有文件`／`人工訪談` | `<參照>` | `<範圍明確的主張>` | `<負責人>` | `<日期>` | `AUTO_EXTRACTED` | `<備註>` |

每項已記錄的事實都要保留其 `sourceEvidence` 及 `reviewStatus`。人工訪談必須標明談話者／負責人及審查日期。衝突必須明確保留並轉為人工審查問題；不得依來源順序或 AI 偏好自行解決。

## 技術 API 清單

此清單保持領域中立，僅供描述。列出 operation 不代表註冊 Tool、授權執行或核准 Assistant 使用。

```yaml
technicalApiInventory:
  - operationId: "<來源-operation-id-或穩定的本地-id>"
    source: "<來源-id>"
    method: "<HTTP-method>"
    path: "<已記錄的-path>"
    readWrite: "<READ|WRITE|UNKNOWN>"
    authenticationRequirement: "<不含機密的技術說明>"
    technicalDescription: "<觀察到的傳輸行為>"
    requestParameters:
      - name: "<名稱>"
        location: "<path|query|header|cookie>"
        type: "<型別>"
        required: false
        allowedValues: null
        default: null
        technicalDescription: "<有來源依據的說明>"
        businessMeaning: null
        reviewStatus: NEEDS_HUMAN_REVIEW
        sourceEvidence: ["<來源-id#位置>"]
    requestBody:
      contentType: "<媒體型別或-null>"
      required: false
      schema: {}
      sourceEvidence: []
    responseSchema:
      statusCodes: []
      schema: {}
      sourceEvidence: []
    httpErrors:
      - status: "<狀態>"
        technicalMeaning: "<有來源依據的含義>"
    applicationErrors:
      - code: "<代碼>"
        technicalMeaning: "<有來源依據的含義>"
    reviewStatus: AUTO_EXTRACTED
```

若沒有可靠來源能確認參數的業務含義，請精確使用：

```yaml
businessMeaning: null
reviewStatus: NEEDS_HUMAN_REVIEW
```

絕不可僅憑欄位名稱、route 名稱、operation ID、sample 值、UI label 或鄰近欄位推斷正式環境業務語意。

## 技術回應清單

只記錄評估潛在能力、projection 或安全錯誤所需的欄位。原始回應清單不代表可揭露原始回應。

```yaml
technicalResponseInventory:
  - operationId: "<operation-id>"
    fields:
      - jsonPath: "<JSONPath-或-JSON-Pointer>"
        type: "<型別>"
        nullable: true
        technicalDescription: "<有來源依據的形狀或行為>"
        businessMeaning: null
        sensitivity: "<PUBLIC|INTERNAL|CONFIDENTIAL|RESTRICTED|UNKNOWN>"
        assistantEligible: false
        reviewStatus: NEEDS_HUMAN_REVIEW
        sourceEvidence: ["<來源-id#位置>"]
```

`amount`、`status`、`count`、`current`、`total`、`qty` 及 `value` 等名稱不足以確認單位、母體、時間邊界、彙總方式、生命週期含義或正式環境業務權威。

## 業務概念目錄

概念是由客戶擁有的語意。選用的 `domain`、`entity`、`operation` 及 `measure` 欄位可協助整理含義，但並非必填，也不得只為填滿分類而捏造。

```yaml
businessConcepts:
  - conceptId: "<穩定且限定客戶範圍的-id>"
    canonicalName: "<客戶核准的名稱>"
    description: "<客戶核准的定義>"
    aliases: []
    relationships:
      - type: "<客戶定義的關係>"
        targetConceptId: "<概念-id>"
    domain: null       # 選用
    entity: null       # 選用
    operation: null    # 選用
    measure: null      # 選用
    sourceEvidence: []
    reviewStatus: NEEDS_HUMAN_REVIEW
```

## 業務詞彙

業務詞彙是由客戶擁有的語意設定。它不能授予身分、權限、執行、Tool、Connector 或證據權威。

```yaml
businessVocabulary:
  - canonicalTerm: "<詞彙>"
    aliases: []
    abbreviations: []
    deprecatedTerms: []
    description: "<客戶核准的含義>"
    sourceEvidence: []
    reviewStatus: NEEDS_HUMAN_REVIEW
```

即使 key、alias、actor、organization 或 HostApp 發生碰撞，也不得把多個客戶的語意候選項目合併到同一個候選池。

## 助理能力目錄

能力描述使用者可透過 Assistant 完成的明確業務事項。能力不是 API endpoint，也不得只以 HTTP method／path 命名或定義。

```yaml
assistantCapabilities:
  - capabilityKey: "<限定客戶範圍的-key>"
    label: "<安全且使用者可見的標籤>"
    description: "<業務能力>"
    kind: "<READ_ONLY_TOOL|KNOWLEDGE|META_HELP|CONVERSATION|其他經審查的類型>"
    discoverable: false
    active: false
    sourceEvidence: []
    reviewStatus: NEEDS_HUMAN_REVIEW
```

能力身分限定於已驗證的 Customer、integration 及適用的 HostApp 情境。另一個客戶即使有相同 key，也毫無關聯。

## 能力語意定義

```yaml
capabilitySemantics:
  - capabilityKey: "<能力-key>"
    locale: "<語系>"
    businessMeaning: "<客戶核准的含義>"
    aliases: []
    examples: []
    negativeExamples: []
    concepts: []
    domain: null       # 選用
    entity: null       # 選用
    operation: null    # 選用
    measure: null      # 選用
    sourceEvidence: []
    reviewStatus: NEEDS_HUMAN_REVIEW
```

語意範例是比對／評估資料，不是執行權威。它們不能建立 capability、Tool、argument、route、permission 或 API call。

## 能力參數

同時記錄 Assistant 可以辨識的內容，以及目前已核准綁定可以執行的內容。可辨識絕不代表支援執行。

```yaml
capabilityParameters:
  - capabilityKey: "<能力-key>"
    name: "<標準參數名稱>"
    type: "<型別>"
    required: false
    businessMeaning: "<客戶核准的含義>"
    semanticTerms: []
    canonicalValues: []
    validation: "<封閉驗證規則>"
    recognized:
      values: []
      description: "<語意解析可以辨識的內容>"
    executable:
      values: []
      description: "<啟用中的已核准綁定可以執行的內容>"
    sourceEvidence: []
    reviewStatus: NEEDS_HUMAN_REVIEW
```

不支援的值必須依權威執行期契約產生型別化的釐清／無法使用結果。不得默默將其轉換成另一個支援值、擴大範圍或捨棄已提供的參數。

## 能力輸出契約

定義標準的 Assistant 業務結果，而非客戶原始 API 回應。每個欄位都必須通過業務、敏感度、最小化及安全審查。

```yaml
capabilityOutputContracts:
  - capabilityKey: "<能力-key>"
    schema: "<有版本的-schema-id-或-inline-封閉-schema>"
    fields:
      - name: "<標準欄位名稱>"
        type: "<型別>"
        businessMeaning: "<客戶核准的含義>"
        nullable: true
        safeForAssistant: false
        sourceEvidence: []
        reviewStatus: NEEDS_HUMAN_REVIEW
```

## 能力探索中繼資料

此中繼資料支援「你可以做什麼？」、「你現在可以回答什麼？」及「可以問哪些問題？」等問題。探索結果只能從目前範圍內、啟用、可探索且已授權的能力集合衍生。

```yaml
capabilityDiscovery:
  - capabilityKey: "<能力-key>"
    locale: "<語系>"
    visible: false
    title: "<安全標題>"
    description: "<安全說明>"
    examples: []
    reviewStatus: NEEDS_HUMAN_REVIEW
```

絕不可透過探索中繼資料揭露內部 Tool key、客戶 API URL、憑證、Connector 拓撲或內部權限實作。

## 能力至 Tool 的綁定

這是限定於中央客戶範圍的設定。它將經人工審查的能力收斂至既有執行契約，但不授予任何執行或權限權威。

```yaml
capabilityToolBindings:
  - bindingId: "<綁定-id>"
    capabilityKey: "<能力-key>"
    active: false
    semanticConstraints: []
    toolKey: "<已註冊的-tool-key>"
    toolVersion: "<精確版本>"
    parameterMappings: []
    sourceEvidence: []
    reviewStatus: NEEDS_HUMAN_REVIEW
```

只能綁定已註冊、已核准、啟用且 schema 相容的標準 Tool 契約。執行時，既有 Tool Registry、CustomerToolPolicy、輸入驗證、風險、權限、Connector、projection 及證據控制仍是權威。每個已提供的標準參數都必須獲得處理；不得默默丟棄任何參數。

## 標準 Tool 契約

標準 Tool 契約是由既有中央 Tool 權威擁有、可重複使用的業務執行介面。

```yaml
canonicalToolContractReference:
  toolKey: "<已註冊的-tool-key>"
  version: "<精確版本>"
  businessMeaning: "<經審查的業務操作>"
  inputSchema: {}
  outputSchema: {}
  timeout: "<有上限的期間>"
  readWrite: "<READ|WRITE>"
  registryEvidence: "<權威註冊參照>"
  reviewStatus: NEEDS_HUMAN_REVIEW
```

契約不得包含客戶 API URL、客戶憑證、客戶 token 或客戶專屬 endpoint。本節用來參照／審查權威 Tool 契約，不是定義第二套 Tool registry。

## 客戶端本地 Operation 對應

客戶專屬 API 執行細節屬於客戶端本地 Connector Runtime 設定。本接入紀錄可以描述提議的對應以供審查，但不會啟用或取代權威 operation manifest。

```yaml
customerLocalOperationMappings:
  - canonicalOperation: "<標準-operation>"
    upstream:
      method: "<固定且經審查的-method>"
      path: "<固定且經審查的-path>"
    argumentMappings: []
    response:
      validation: "<封閉且有界限的驗證>"
      extraction: "<封閉且經審查的擷取方式>"
      normalization: "<標準結果正規化>"
    limits:
      timeout: "<有上限的期間>"
      maximumResponseBytes: "<有上限的大小>"
    safeErrors: []
    sourceEvidence: []
    reviewStatus: NEEDS_HUMAN_REVIEW
```

LLM、使用者輸入、頁面情境或中央 Assistant 絕不可選擇任意 URL、path、method、response pointer 或 credential profile。

## 憑證與工作階段責任歸屬

只記錄責任歸屬；絕不可將憑證資料放入接入產物。

```yaml
credentialSessionOwnership:
  credentialOwner: CUSTOMER_LOCAL
  refreshOwner: CUSTOMER_LOCAL
  revocationOwner: CUSTOMER_LOCAL
  credentialProviderReference: "<非機密的本地-provider-id>"
  sessionBoundaryNotes: "<僅記錄責任歸屬與生命週期>"
  reviewStatus: NEEDS_HUMAN_REVIEW
```

不得在此處或中央 Backend 儲存 AccessToken、RefreshToken、密碼、API key、session cookie、私有簽章金鑰或其他原生憑證資料。`connectorContextRef` 是不透明的暫時性參照，不是憑證或語意設定；其值不得複製到本文件。

## 權限需求

```yaml
permissionRequirements:
  - capabilityKey: "<能力-key>"
    requiredRoles: []
    requiredScopes: []
    requiredPolicies: []
    sensitivity: "<分類>"
    authoritySource: "<既有中央權威參照>"
    reviewStatus: NEEDS_HUMAN_REVIEW
```

LLM 不擁有權限權威。Connector Runtime 不會取代中央權限權威。Pack 中繼資料、使用者文字及接入文件不能主張身分、role、scope、policy 決策或授權。

## 知識與文件能力

並非每個查詢都需要 Tool。SOP、手冊、政策、FAQ、程序及內部文件可作為既有已授權 RAG／知識處理路徑的候選來源，但必須遵守 Customer／organization／permission 篩選及證據規則。

```yaml
knowledgeCapabilities:
  - key: "<知識能力-key>"
    description: "<業務資訊需求>"
    sources: []
    retrievalAllowed: false
    sensitivity: "<分類>"
    sourceEvidence: []
    reviewStatus: NEEDS_HUMAN_REVIEW
```

此中繼資料不能選擇無權存取的文件、包含文件內容、建立第二套 RAG stack、定義排序權威或自行成為證據。

## Meta 與 Help 能力

Meta／help 回答應動態描述目前範圍內、啟用、可探索且已授權的能力。它們不會呼叫客戶業務 API。

```yaml
metaHelpCapability:
  supportedQuestions:
    - "你可以做什麼？"
    - "你能回答哪些問題？"
    - "我可以怎麼問？"
  eligibilityInputs: [active, discoverable, authorized]
  customerBusinessApiRequired: false
  reviewStatus: NEEDS_HUMAN_REVIEW
```

## 對話與追問語意

```yaml
conversationFollowUpSemantics:
  - capabilityKey: "<能力-key>"
    inheritableParameters: []
    replaceableParameters: []
    nonInheritableParameters: []
    clarificationRules: []
    sourceEvidence: []
    reviewStatus: NEEDS_HUMAN_REVIEW
```

先前對話是情境，不是身分、權限、能力、Tool 或證據權威。繼承必須限制在目前已驗證範圍及目前啟用能力的相容性內。

## 不支援能力待辦清單

```yaml
unsupportedCapabilityBacklog:
  - userNeed: "<觀察到的需求>"
    businessConcept: "<概念-id-或-null>"
    candidateCapability: "<候選能力或-null>"
    reason: "<不支援原因>"
    sourceEvidence: []
    priority: "<客戶擁有的優先順序>"
    reviewStatus: NEEDS_HUMAN_REVIEW
```

待辦項目不會授權備援執行或以最接近的能力替代。

## 人工審查問題

當 Codex、自動化工具或審查者不知道答案時，應建立問題，不得猜測。

```yaml
humanReviewQuestions:
  - source: "<來源-id-或審查階段>"
    subject: "<欄位、能力或衝突>"
    question: "<一個可回答的問題>"
    reason: "<來源權威不足的原因>"
    blocking: true
    owner: "<負責人>"
    resolution: null
    reviewStatus: NEEDS_HUMAN_REVIEW
```

## 語意評估資料集

避免以單一「特殊語句」驗收。每項能力都應包含正向改寫語句、負向範例、歧義範例、缺少參數案例、不支援參數案例及追問。

```yaml
semanticEvaluationDataset:
  - caseId: "<穩定的案例-id>"
    category: "<POSITIVE|NEGATIVE|AMBIGUOUS|MISSING_PARAMETER|UNSUPPORTED_PARAMETER|FOLLOW_UP>"
    locale: "<語系>"
    utterance: "<測試語句>"
    priorTurns: []
    expected:
      intentType: "<預期的型別化-intent>"
      capability: "<能力-key-或-null>"
      parameters: {}
      execution: "<EXECUTE|CLARIFY|UNAVAILABLE|NO_EXECUTION>"
    reviewStatus: NEEDS_HUMAN_REVIEW
```

資料集限定於客戶範圍。它們必須測試碰撞／隔離，且絕不可形成全域具體化的跨客戶語意候選池。

## 安全審查

- [ ] LLM 無法建立任意 API call。
- [ ] LLM 無法選擇任意 URL、path 或 method。
- [ ] LLM 無法繞過 Capability Registry。
- [ ] LLM 無法繞過 Tool Registry。
- [ ] LLM 無法繞過 permission 或 policy 檢查。
- [ ] LLM 無法存取客戶憑證。
- [ ] 客戶憑證仍由客戶端本地管理。
- [ ] 客戶原始回應已完成驗證、限制、最小化及投影。
- [ ] 跨客戶語意候選項目絕不會混合或同時具體化。
- [ ] Capability／binding 中繼資料不含具權威性的身分或權限主張。
- [ ] 接入產物不含 token、機密、原始原生憑證或 private key。
- [ ] 不支援的含義以失敗即關閉處理，不會默默替換或任意執行。

## 部署責任歸屬矩陣

| 關注事項 | 負責方 | 權威位置／邊界 |
| --- | --- | --- |
| 通用 Core | 中央 Assistant | 應用程式程式碼及已驗證的中央契約 |
| Intent Router | 中央 Assistant | 既有 query-understanding／routing 路徑 |
| Semantic Resolver | 中央 Assistant | 通用 resolver 機制；只使用限定範圍的客戶語意 |
| Tool Registry | 中央 Assistant | 既有標準 ToolDefinition registry |
| Canonical Tool Contract | 中央 Assistant | 已註冊、核准且有版本的 ToolDefinition |
| Customer Profile | 中央 Assistant、客戶範圍設定 | 已驗證的 integration 設定；不得覆寫身分 |
| Business Vocabulary | 客戶擁有；由中央使用的設定 | 客戶範圍語意設定／capability pack |
| Capability Catalog | 客戶擁有；由中央驗證的設定 | 客戶範圍 capability pack |
| Capability to Tool Binding | 中央客戶範圍設定 | 已驗證、將 capability pack 綁定至既有 Tool 契約的設定 |
| Connector Registration | 中央 Assistant | 既有可信任 Connector／adapter 註冊及 endpoint policy |
| Customer API Operation Manifest | 客戶端本地 Connector Runtime | 固定且已驗證的本地 manifest |
| API Mapping | 客戶端本地 Connector Runtime | 本地設定中的固定參數／回應對應 |
| Credential Provider | 客戶端本地 Connector Runtime | 已註冊的本地 provider／strategy |
| Native Credentials | 僅限客戶端本地系統 | 受保護的客戶端憑證／session 權威；絕不進入中央系統 |
| `connectorContextRef` | 客戶端本地生命週期；中央只暫時傳遞 | 不透明、短期且可撤銷的參照；絕不是語意或憑證儲存 |

此矩陣記錄目前中央 Assistant 與客戶端本地 Connector Runtime 的邊界，不會重新配置或複製任何權威。

## 建議的客戶設定版面

以下僅為概念性的接入／架構指引，不是執行期載入器 schema；本文件工作不會建立這些檔案。

```text
customer-config/
└── <customer-id>/
    ├── customer-profile.yaml
    ├── business-concepts.yaml
    ├── vocabulary.yaml
    ├── capabilities.yaml
    ├── bindings.yaml
    ├── permissions.yaml
    ├── knowledge-sources.yaml
    ├── semantic-evals.yaml
    └── review-status.yaml
```

客戶端本地概念版面：

```text
connector-runtime/
└── config/
    ├── operation-manifest.yaml
    ├── credential-provider-config
    ├── response-mapping
    └── deployment-config
```

不得只為符合這些範例而修改正式環境載入器。正式環境設定必須使用另行審查且具權威性的執行期 schema。

## 接入生命週期

```text
客戶技術來源
→ 自動化盤點
→ 業務語意推斷候選項目
→ 人工審查
→ HUMAN_VERIFIED 語意
→ 能力目錄
→ 能力 → Tool 綁定
→ 客戶端本地 operation 對應
→ 權限／安全驗證
→ 語意評估
→ 端對端驗收
→ 正式環境啟用
```

AI 推斷不是正式環境權威。每個箭頭都是審查關卡，不是自動提升。正式環境啟用需要另行驗證權威執行期產物，並取得明確人工核准。

## 最終審查紀錄

```yaml
finalReview:
  technicalOwnerApproval: null
  businessOwnerApproval: null
  securityOwnerApproval: null
  operationsOwnerApproval: null
  unresolvedBlockingQuestions: []
  semanticEvaluationEvidence: []
  endToEndAcceptanceEvidence: []
  productionActivationApproved: false
  approvalDate: null
  reviewStatus: NEEDS_HUMAN_REVIEW
```
