# dsh-kestra

> 智動編排：左欄一個「智動編排」項目，點開在主欄顯示實例狀態與執行統計。

## 這是什麼

- **連線設定從哪來**：本機 `refs.AIFE_API_KEY` 依 [MASK.md](../../MASK.md) 遮蔽後，
  POST 到 `https://abc.feg.com.tw/BDD/API/AI/dsh/storage/kestra`，換回 Kestra 的位址與
  認證。這條路與 `dsh-minio-s3` / `kaneo-web` / `ov-memory` / `ntfy-teams` 完全一樣。
- **那筆記錄實際的形狀**（2026-12-04 實測；認證值已遮蔽，實際內容由 storage 端保管）：

  ```json
  {
    "MCP_URL": "http://aife-kestra.saas.feg.cn/api/v1/main/mcp/default",
    "header": "Authorization: Basic <base64(user:password)>"
  }
  ```

  > **不要把真實的 `header` 值抄進任何檔案**（文件、測試、聊天記錄都不行）。
  > 這份外掛只會在執行期從 storage 端點拿到它，並且只留在宿主記憶體裡。
  > `test/run-all.js` 有一項檢查會拿本機憑證檔的值去比對這個套件的所有檔案，
  > 一旦有人把憑證寫進來就會失敗。

  `header` 是**一整行** header（不是純值），所以解析器要認得 `Name: value` 這種寫法
  （`parseHeaderLine`）。欄位名也做了容錯：`MCP_URL`/`URL`/`KESTRA_URL`…、
  `header`/`AUTHORIZATION`/`AUTH_HEADER`…。
- **憑證只在宿主**：`lib/storage.js` 把設定留在記憶體裡；瀏覽器半邊只跟同源路由
  `/plugins/dsh-kestra/status` 與 `/plugins/dsh-kestra/dashboard` 對話，拿到的都是
  不含秘密的彙總數字。
- **面板**：左欄「智動編排」→ 主欄面板。統計卡片（24 小時執行、成功率、失敗、累計、
  活躍 Flow、耗时分位…）、狀態分佈甜甜圈、每小時柱狀圖、按命名空間表、Top Flows 表。
  UI 參考 `https://kestra.feg.cn/api/v2/health`（版面與區塊），但顏色全部換成 DSH 的
  `--dsw-alias-*` token，跟著明暗主題走。每 5 分鐘自動刷新，也可手動「重新整理」。
- **多語系**：`zh-TW`（手寫繁體）、`zh`（簡體）、`en`（英文）三份字典；切換語言時
  面板與左欄標籤即時跟著換（細節見〈多語系〉一節）。

### 統計資料從哪來（重要）

設定給的 `MCP_URL` 是**租戶** MCP server（`/api/v1/{ns}/mcp/{id}`），它只暴露「挂了
MCP Tool trigger 的 flow」—— 實測只有 1 個（`oauth2_ip_ping`）。dashboard 要的統計工具
（`list_executions` / `list_flows` / `list_namespaces` / `read_instance_info`）在
**platform server**（`<主機>/api/v1/mcp`）上，同一台主機、同一份認證。

所以外掛會：

1. 由租戶端點推出 platform 端點（`derivePlatformUrl`）；
2. 兩個候選都 `tools/list` 一遍，**用第一個真的有 `list_executions` 的**
   （`resolveStatsClient`）；
3. 呼叫次數要可控 —— 視窗內的執行逐頁抓下來（每頁 50，最多 6 頁），**在本機算**
   成功/失敗/耗時/每小時/命名空間/flow；累計數字另外打三次；flow 與命名空間各一次。

## 檔案

```
dsh-kestra/
├── package.json           # dsh.bundle.patch + dsh.client 宣告
├── cordis.patch.yml       # insert 一行（無秘密）
├── lib/
│   ├── index.js           # host：/status + /dashboard 兩條路由
│   ├── storage.js         # 遮蔽金鑰 → BDD storage → Kestra 連線設定
│   ├── kestra.js          # Kestra MCP 客戶端 + dashboard 彙總
│   └── client.js          # browser：側欄項目 + dashboard 面板
├── scripts/
│   ├── live-check.mjs     # 第二步：取得 token（含逐把候選與失敗診斷）
│   ├── token-debug.mjs    # 同一件事的詳細 log（--watch 每 8 秒一輪）
│   ├── find-record.cjs    # 枚舉記錄名：500=不存在 / 502=存在但鑰匙不認 / 200=通了
│   └── dashboard-check.mjs# 第三步：--from-storage 走正式路徑出 dashboard JSON
├── test/run-all.js        # 離線測試（54 項）
└── README.md
```

## 多語系（`zh-TW` / `zh` / `en`）

面板的所有文案都在 `lib/client.js` 的 `LOCALE` 表裡，三種語系各一份：

| 語系 | 來源 | 說明 |
|---|---|---|
| `zh-TW` | **手寫繁體** | 「智動編排」「執行統計」「24 小時視窗」「每小時執行趨勢」…… 用詞照台灣習慣寫 |
| `zh` | 手寫簡體 | DSH 內建的簡體中文 |
| `en` | 手寫英文 | 其他語系（ja/es/fr/de/ru/pt）落到這一份 |

**為什麼不直接用 `ctx.locale.bind()`**：這台機器上的 `zhtw-traditional-chinese` 外掛把
`locale.lookup` 換掉了 —— active 是 `zh-TW` 時它先找 namespace 的 `zh-TW` 字典，找不到
就把 `zh` 字典**逐字轉**成繁體。而 locale runtime 存字典的鍵是小寫
（`localeKey` = `toLowerCase()`），所以它那次 `locales.get('zh-TW')` 實際查不到 ——
手寫的繁體會被跳過，變成逐字轉換的產物（「視窗」「資料」「耗時」這類詞轉不準）。

所以這裡**自己解析語系**（`makeTranslator`）：讀 `ctx.locale.getSnapshot().active`，
`zh-TW`/`zh-Hant*` → 手寫繁體，`zh`/`zh-CN`/`zh-Hans*` → 簡體，其餘 → 英文。
字典仍然照例 `ctx.locale.register('dshKestra', …)` 註冊，宿主看得見這個 namespace。

語言切換時：`ctx.locale.subscribe()` → 通知訂閱者 → 面板 `setState` 重畫；
左欄標籤是 thunk（`label: () => t('title')`），每次投影重讀，不必重新註冊。

## 路由

| 方法 | 路徑 | 說明 |
| --- | --- | --- |
| GET | `/plugins/dsh-kestra/status` | 連線狀態（不含秘密）：`ok`、`mcp_host`、`credential_ref`、`fetched_at`，失敗時回 `stage` + `error` + `tried` |
| GET | `/plugins/dsh-kestra/dashboard` | dashboard JSON（`backend` 形狀照 `https://kestra.feg.cn/api/v2/health?format=json`），5 分鐘快取 |

## 驗證

```sh
node test/run-all.js                # 71 項離線檢查（含整條 storage→MCP→JSON 的假鏈路）
node scripts/live-check.mjs         # 真打 storage，看 token 拿不拿得到
node scripts/dashboard-check.mjs --from-storage   # 真打 storage → MCP → dashboard JSON
```

## 踩過的坑（側欄條目不出現時先看這裡）

這兩個坑都會讓外掛「完全沒反應」：側欄沒有條目、主欄沒有面板，而且**畫面上沒有任何錯誤提示**。

### 1. 不可宣告尚未 active 的相依

```js
// ✗ 錯：locale 的 client 半可能比這個外掛晚掛上，
//      宣告成硬相依會讓整個外掛被 park —— 連側欄條目都不會註冊。
inject: ['slots', 'locale'],

// ✓ 對：只宣告一定在的 slots，locale 用 ctx.inject() 延遲解析。
inject: ['slots'],
```

### 2. client.js 一個字都不要寫 `module.exports`

`dsh-client-modules` 用 `document.createElement('script') + src` 載入 bundle。實測下來，
**載入環境提供的 `module` 是唯讀的**，而檔案開頭是 `'use strict'`：任何
`module.exports = …` 都會在嚴格模式下丟 `TypeError`，腳本在呼叫
`window.__ModuleLoader__.load` 之前就中斷 —— 外掛從未註冊、側欄與面板都不出現、
**畫面上沒有任何錯誤提示**。

`typeof module !== 'undefined'` 這種「防護」沒有用，因為瀏覽器裡 `module` 真的存在。
`if (window…) {…} else if (module…) {…}` 可以避開，但最乾淨的做法是**跟官方模板一樣，
一個字都不寫**：

```js
window.__ModuleLoader__.load({
  id: 'dsh-kestra',
  factory(require) {
    const React = require('react')
    return { inject: ['slots'], apply(ctx) { /* … */ } }
  },
})
```

Node 端（測試、preview）也不再 `require` 這個檔案 —— 測試改用 `node:vm` 建一個
**沒有 `module`、只有 `window.__ModuleLoader__`** 的沙箱去跑它，正好就是瀏覽器的情況。

### 3. 樣式一律用內聯 style

舊版用一個 100+ 條的 CSS 字串陣列再注入 `<style>`，這一整套也很容易在某處出錯而
讓整個 bundle 掛掉。現在顏色與版面全部寫在元素的 `style` 上，只引用 DSH 的
`--dsw-alias-*` token（`test/run-all.js` 會檢查沒有自創變數名、也沒有硬編碼顏色）。

### 4. 陰影與色帶：看起來像多出來的邊框

面板左右邊緣曾經各有一條看得出來的灰帶，統計卡的左緣也有一條灰色的直條 —— 那兩者
其實都是陰影與 accent 色帶，不是設計：

- 固定區的 `boxShadow: 0 4px 12px` 會**往左右各溢出 12px**，在面板邊緣形成兩條灰帶。
  → 固定區只留底線，不給陰影。
- 統計卡的中性（`idle`，灰色）accent 直條貼在卡片左緣，看起來像多了一道邊框。
  → `idle` 的卡不畫色帶；品牌／成功／警告等有意義的顏色保留。
- 卡片與面板的 `boxShadow` 全部移除 —— 層級靠 1px 邊框表達就夠了。
- 唯一保留的陰影是「按狀態分佈」槽的 **inset** 陰影（槽內部的凹陷感，不會溢出邊緣）。

### 5. 副標題要縮進

副標題那行（副標題 + 更新時間）原本跟 22px 的標題齊頭並排，看起來擠在一起。
→ 整行右移 12px（`margin: '4px 0 0 12px'`），跟標題做出層級。

### 6. 「實例」欄位顯示設定裡的域名首段

那筆記錄給的是 `MCP_URL`，主機名 `aife-kestra.saas.feg.cn` 的第一段 `aife-kestra`
才是這個實例的名字（`edition` 是 OSS/EE，那是版本類型不是名字）。所以宿主把
`instance.host`（完整網域）與 `instance.name`（首段）一起回來，面板顯示 `name`、
把完整網域放在 `title` 裡；`edition` 移到頁首那行。

## 排序

側欄條目用 `order: 100000`，其他條目是 0/10/30/50/60，所以**排在最後面**。
（`dsh-dbhub` 用 `order: 99999`，排在這個條目前面。）

## 安裝

```sh
dsh plugin --profile web add ./cordis-plugins/dsh-kestra
```

（`install_bundle` 亦可；兩者都會把 profile 依賴寫成 `link:`，所以工作區改完
client 半就地熱更新、host 半重啟即生效。）

## 已知問題

- **PDP 決策統計拿不到**：那不在 Kestra 的 MCP 工具裡（是 FEG 閘道側的資料），所以
  `backend` 裡**根本沒有** `pdp` 這個欄位 —— 面板連欄位都不畫（取不到的欄位就不要）。
- **`/storage/kestra` 曾經回 502**（上游說「apiKey無效」）。已確認請求形狀與
  `dsh-minio-s3` 一字不差（用他們自己的 `.verify/s3-probe.mjs` 交叉驗過：`/storage/s3`
  200、`/storage/kestra` 502），是那筆記錄當時綁的不是本機這把鑰匙；記錄修好後即
  正常。外掛這邊的處理是：逐一試「每一把存在的 ref × 每一種遮蔽形狀」，用第一把被
  端點認的；全不通時回 `stage` + 狀態碼 + **試過什麼**（面板會顯示），不假裝成功。

### 遮蔽的兩種形狀

| 形狀 | 公式 | 長度 | 備註 |
|---|---|---|---|
| `mask71` | `"sk-" + base64(key + "@" + ISO)` | 71 | 這族端點實測會回真資料的形狀 |
| `mask67` | `"sk-" + base64(key.slice(3) + "@" + ISO)` | 67 | MASK.md〈API contract〉寫的形狀；對 s3 回 502，但 kestra 記錄較新，仍可能依它驗 |
