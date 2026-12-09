# Feature Specification: Feature 018 — Conversation Quality

**Canonical Feature Path**: `specs/018-conversation-quality`
**Feature Branch**: `018-conversation-quality`（自 017 分支的 `7d14261` 分出；017 尚未合併回 main）
**Created**: 2026-12-08
**Status**: Draft
**Predecessor Baseline**: 017 Gate 5（`7d14261`），產品版本 `1.0.0-rc.1`

## Problem Statement

以第一個上線客戶的實際題組（37 題，本機 `.local-eval`，baseline 2026-12-08：通過 11、已知問題 26、失敗 0）檢查，AI 助理的對話能力有五類問題：

1. **問其他對象，卻用登入公司的數字回答**：問題指名其他公司、其他廠商或某個部門時，AI 助理仍以登入公司的統計資料回答。同類問題有時拒答、有時回答，不一致。
2. **沒有合適的 Tool，卻硬套最接近的 Tool**：問的期間（下週、這幾天）或資料（即將到期的清單）沒有任何 Tool 提供時，AI 助理仍以期間或主題相近的統計資料回答。
3. **Tool 已涵蓋的比較題答不出來**：統計 Tool 本身就包含與上一期的比較，但「本週跟上週比」這類問題被拒答或要求澄清。
4. **回答夾雜內部用語**：欄位名稱、代碼值（例如 `Current`、`thisWeek`）與 UTC ISO 時間字串直接出現在回答中。
5. **澄清與拒答訊息太籠統**：例如「請補充更明確的查詢目標」，使用者不知道能查什麼、該怎麼改問。

此外，同一題兩次執行的結果可能不同。原因是本機與部署環境都以 LLM 選 Tool，而可以用規則判斷的部分（範圍、期間、比較）目前也交給 LLM。

能回答的範圍也受限於核心能力：常見的列表類 API 一次回傳全部資料、需要日期區間條件，目前的 Connector 與 Capability 都無法處理，客戶無法開放這類 Tool。

## Scope and Authority

- **Phase A（核心修正）**：修正上述五類問題與不確定性。
- **Phase B（核心擴充）**：補上列表類 Tool 需要的通用能力（大量資料摘要、日期區間參數、至少一個條件），並以第一個客戶的列表類 Tool 驗證。
- **客戶內容不進核心**：核心的程式、測試、文件與本 spec 都不得出現客戶的名稱、端點、Tool 名稱或業務詞彙；核心測試一律使用合成客戶。客戶的 Tool、設定、題組與對照表放在客戶 repo。每個 Gate 以一次全 repo 檢查確認（017 T025 的做法，不另設守門測試）。
- **安全原則不變**：Tool 只在 Customer／Integration／HostApp／權限範圍內提供；LLM 的輸出一律經伺服器驗證；任何檢查失敗都 fail closed（不回答、要求澄清或拒答），不得退回「用最接近的 Tool 回答」。
- **驗收方式**：本機 `.local-eval`（不進版控）以客戶題組執行，與該客戶的 baseline 比對。題組與題目對照放在客戶 repo。
- **不在本 feature 範圍**：一題呼叫多支 Tool；依登入者身分解讀同一句話；中文名稱類的查詢參數；文件問答；`assistant init`／`dev up`；正式版 `1.0.0` 發布。

## User Scenarios & Testing

### User Story 0 — 開發基線（Priority: P0）

1. **Given** 開啟 `specs/README.md`，**then** 018 列為進行中；`.specify/feature.json` 指向 018。
2. **Given** `.local-eval` 與客戶題組，**then** 018 開始前以連續 3 次執行建立 baseline，記錄通過數、已知問題數與一致率。

### User Story 1 — 只回答登入範圍內的對象（Priority: P1）

身為使用者，我問到其他公司、其他廠商或不明對象時，AI 助理不會拿登入公司的資料代答。

**Independent Test**: 題組中「對象範圍」類題目在連續 3 次執行中都是拒答或要求澄清，且沒有呼叫任何 Tool。

1. **Given** 問題指名登入公司以外的公司、廠商或客戶（包含專有名稱與「其他廠商」「別家公司」這類說法），**when** 沒有任何 Tool 宣告能以該對象為查詢條件，**then** 不呼叫 Tool，回答「只能查詢你登入公司範圍內的資料」並說明可以查什麼。
2. **Given** 問題提到無法確定是否屬於登入範圍的對象（例如某個部門），**then** 要求澄清，並說明目前的資料是以登入公司整體計算。
3. **Given** 追問換成其他對象（「那其他廠商呢？」），**then** 不沿用上一題的範圍，依第 1 點處理。
4. **Given** 客戶設定了公司範圍規則（query-scope），**then** 本機與部署環境都會載入並套用；規則判定越界時，即使 LLM 選了 Tool 也不執行。

### User Story 2 — 沒有合適的 Tool 就明說（Priority: P1）

**Independent Test**: 題組中「沒有合適的 Tool」類題目在連續 3 次執行中都是拒答或要求澄清，沒有呼叫 Tool，且訊息列出目前可查詢的資料。

1. **Given** 問題要求的期間不在任何 Tool 提供的期間內（下週、這幾天、昨天），**then** 不呼叫 Tool，說明目前提供的期間。
2. **Given** 問題要求的資料不在任何 Tool 的輸出內容中，**then** LLM 必須回覆「沒有合適的 Tool」；伺服器不以其他 Tool 代答。

### User Story 3 — 能回答 Tool 已涵蓋的比較題（Priority: P1）

**Independent Test**: 題組中「比較」類題目在連續 3 次執行中都以對應期間的 Tool 回答，且回答包含上一期的數字或增減。

1. **Given** Capability 宣告某期間的輸出包含與上一期的比較，**when** 問題同時提到該期間與上一期，**then** 選擇該期間的 Tool，不因「出現兩個期間」而拒絕。
2. **Given** 問題同時提到兩個期間，但沒有任何 Capability 宣告這組比較，**then** 維持拒絕，並說明可以分開問。
3. **Given** 第一句就帶「呢」等追問用詞但沒有上一題，**when** 問題本身已完整，**then** 照一般問題處理，不要求澄清。

### User Story 4 — 回答使用一般人看得懂的用語（Priority: P1）

**Independent Test**: 題組中「用語」類題目的回答不含欄位名稱、代碼與 ISO 時間字串。

1. **Given** Tool 結果的欄位與代碼值，**then** 交給 LLM 前已換成 Tool 定義宣告的中文名稱（例如 `Current` → 本期）。
2. **Given** 日期時間欄位，**then** 以 Asia/Taipei 的「YYYY/MM/DD HH:mm」呈現。
3. **Given** 回答仍出現證據中的欄位名稱、代碼或 ISO 時間字串，**then** 伺服器在串流時就以宣告的中文名稱與台北時間取代；沒有宣告中文名稱的欄位保留原名。

### User Story 5 — 具體的澄清與拒答訊息（Priority: P1）

**Independent Test**: 題組中所有拒答與澄清的訊息都包含「目前可以查詢的資料」與至少一個可直接點選的問法。

1. **Given** 任何澄清或拒答，**then** 訊息說明原因（缺少什麼、為什麼不能回答），並列出目前此身分可查詢的資料（依權限過濾後），附上 assistant-experience 的建議問法。
2. **Given** 缺少必要條件，**then** 列出可以使用的條件。

### User Story 6 — 同一題每次的處理方式一致（Priority: P1）

**Independent Test**: 全部題目連續執行 3 次，每題 3 次的結果（outcome 與 Tool）一致的比例 ≥ 95%；User Story 1–3 的題目必須 100% 一致。

1. **Given** LLM 選 Tool，**then** 範圍、期間、比較、必要條件等可以由規則判斷的部分，都由伺服器以確定性規則檢查。
2. **Given** `ASSISTANT_LLM_TOOL_SELECTION_ENABLED`，**then** 程式預設值與 `.env.example` 改為 `true`，與本機、deploy-kit 一致；設為 `false` 時仍使用規則式比對。

### User Story 7 — 列表類 Tool（Priority: P2，Phase B）

身為客戶串接工程師，我可以把「一次回傳全部資料、以日期區間或識別碼篩選」的列表 API 開放成 Tool。

**Independent Test**: 合成客戶的列表 Tool 經 Gateway 端到端回答；第一個客戶的列表類題目以預期的 Tool 回答，且以廠商帳號執行時只包含該廠商的資料。

1. **Given** 沒有帶任何條件，**then** 要求澄清並列出可用條件，不呼叫 API。
2. **Given** API 一次回傳全部符合的資料，**then** Connector 只把總筆數、分組數量與前 N 筆（N ≤ 20）的摘要欄位交給 Core；回答說明「共 X 筆，列出前 N 筆」。
3. **Given** 「下週」「昨天」這類期間，**then** 日期區間由伺服器依 Asia/Taipei、一週從週一開始計算，不由 LLM 產生日期。

## Edge Cases

- 問題同時指名其他公司又問 Tool 能回答的資料：依 User Story 1 拒答，不回答登入公司的資料。
- LLM 回覆格式錯誤或逾時：維持現有的 fail closed，但訊息改為 User Story 5 的格式。
- 列表 API 的上游回應超過 Connector 的位元組上限：fail closed，回答「符合條件的資料太多，請縮小範圍」並列出可用條件。
- 客戶沒有提供欄位中文名稱：該欄位以 Tool 定義的 `description` 呈現；兩者都沒有時保留原名。兩個欄位顯示的名稱相同時（例如只有子欄位有名稱），附上欄位路徑以便區分。

## Requirements

### Functional Requirements

- **FR-001**: LLM 選 Tool 的回覆必須包含問題的對象範圍判斷（登入範圍內、其他對象、不明）；伺服器只在「登入範圍內」時執行 Tool。
- **FR-002**: 客戶的 query-scope 規則必須能透過客戶設定在本機（`local:start`）與 deploy-kit 交付中載入，不需要手動掛載檔案或設定環境變數。
- **FR-003**: 時間解析必須能辨識常見但未提供的期間（昨天、明天、上週、下週、這幾天、上個月、下個月等）；問題的期間不屬於任何可用 Tool 時，伺服器必須拒絕選擇。
- **FR-004**: Capability Pack 必須能宣告某期間的輸出包含與上一期的比較；伺服器依此允許「本期＋上一期」的問題。此欄位為選填，舊版 Pack 行為不變。
- **FR-005**: 沒有上一題時，追問用詞不得單獨造成澄清。
- **FR-006**: Tool 定義的輸出 schema 必須能宣告欄位中文名稱、代碼值的中文名稱與顯示格式；Core 交給 LLM 的證據與最終回答都不得含欄位名稱、代碼與 ISO 時間字串。
- **FR-007**: 所有澄清與拒答訊息必須說明原因並列出目前可查詢的資料與建議問法，且只列出該身分有權限的內容。
- **FR-008**: `ASSISTANT_LLM_TOOL_SELECTION_ENABLED` 的程式預設值改為 `true`。
- **FR-009**: Connector manifest 必須能宣告列表摘要：總筆數、依欄位分組的數量、前 N 筆與保留欄位；摘要在 Connector 內完成，Core 只收到摘要。
- **FR-010**: Capability 參數必須支援日期區間類型：LLM 只能選擇伺服器提供的期間代碼，實際日期由伺服器計算後填入 Tool 參數。
- **FR-011**: Capability 必須能宣告「至少需要其中一個條件」；不符合時要求澄清並列出條件。
- **FR-012**: `assistant validate` 與 JSON Schema 必須支援 FR-004、FR-006、FR-009～FR-011 的新欄位。
- **FR-013**: 所有新判斷（對象範圍、期間不符、比較、必要條件、用語取代）都必須寫入 audit，只記錄判斷結果與原因碼。

## Success Criteria

- **SC-001（Phase A）**：客戶題組連續執行 3 次：對應 User Story 1–5 的題目全部通過，其餘題目沒有退步。
- **SC-002（Phase A）**：3 次執行的一致率 ≥ 95%，User Story 1–3 的題目 100% 一致。
- **SC-003（Phase B）**：合成客戶的列表 Tool 端到端通過；第一個客戶的列表類題目以預期的 Tool 回答，廠商帳號只看到自己的資料。
- **SC-004**：核心全套測試、typecheck、lint 通過；全 repo 檢查沒有客戶內容；客戶 repo 的 `assistant validate` 與 Connector 測試通過。
- **SC-005**：沒有使用新欄位的 Capability Pack、Tool 定義與 manifest 不修改也能繼續載入與運作。

## Assumptions

- 客戶的題組、baseline、題目與 User Story 的對照，以及客戶 Tool 的設計，記錄在客戶 repo。
- 客戶的業務審閱可能調整個別題目的預期，不影響本 spec 的範圍。
