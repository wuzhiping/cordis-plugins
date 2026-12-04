# dsh-dbhub

> 數據資產：左欄一個「數據資產」項目，點開顯示資料庫的**統計**（資產數量、體積、
> 空表、註釋覆蓋率、資料表清單、排行）。

## 這是什麼（v0.1.0）

仿 `dsh-kestra` 做的姊妹包，但**面板只顯示統計** —— 連線細節（端點、主機、工具）
留在 API 與「複製設定」裡，不擺在面板上：面板是給人看的統計，不是給人看的拓撲。

### 憑證從哪來

本機 `refs.AIFE_API_KEY` 依 [MASK.md](../../MASK.md) 遮蔽後，POST 到
`https://abc.feg.com.tw/BDD/API/AI/dsh/storage/dbhub`，換回 DBHub 的 MCP 位址與認證。
與 `dsh-kestra` / `dsh-minio-s3` / `kaneo-web` 同一套機制。**認證只在宿主記憶體裡**。

那筆記錄實際的形狀（2026-12-04 實測）：

```json
{
  "MCP_URL": "<mcp 端點>",
  "header": "Authorization: \"<scheme> <token>\""
}
```

> **不要把真實的 `header` 值抄進任何檔案**（文件、測試、聊天記錄都不行）。
> `test/run-all.js` 有一項檢查會拿本機憑證檔的值去比對這個套件的所有檔案。

兩個容易踩的細節：

1. `header` 的值是**一整行** header（不是純值），解析器要認得 `Name: value`
   這種寫法（`parseHeaderLine`）。
2. 這筆記錄的 token **外面還帶著一對引號**。帶引號送出去對方會回 **401
   Unauthorized**（實測：去掉引號 200 + 工具清單，帶著引號 401），所以
   `stripOuterQuotes()` 會把外層引號剝掉。

## 統計從哪來

用 storage 給的認證走 MCP 工具，**在宿主端彙總好**才給瀏覽器（瀏覽器只吃數字）。

| 來源 | 呼叫 | 拿到的指標 |
| --- | --- | --- |
| `search_objects`（detail_level=names） | 7 種物件類型各一次 | schema／表／視圖／欄位／索引／函式／預存程序的數量 |
| `search_objects`（detail_level=full） | 1 次 | 每張表的欄位數、資料列數、註釋、欄位說明 |
| `execute_sql`（只讀 SELECT） | 3 句 | 資料庫大小、每張表占用、空表、最後統計時間 |

只讀 SQL（`pg_database_size` / `pg_total_relation_size` / `pg_stat_user_tables` …）
讓面板能回答「我的資料庫到底多大、哪張表最占空間、有沒有空表、資料新不新」——
這些是 `search_objects` 給不出來的。**全部是 SELECT**，測試會擋下任何寫入語句。

### 面板上的統計

- **統計卡**（一行六個）：資料表 · 視圖 · 欄位 · 索引 · 資料列總計 · 資料庫大小 ·
  空表 · 註釋覆蓋率 · 最後統計
- **按 schema 分布**（每個 schema 幾張表、多少欄位、占用多大）
- **按類型**（只顯示有值的類型 —— 全是 0 的類別佔版面又沒資訊）
- **資料表清單**（名稱 · schema · 欄位 · 資料列 · 大小 · 最後統計時間 · 註釋）
- **排行**（體積最大 · 資料列最多）

刻意**不做**的統計（單位混加或恆為 0，沒現實意義）：「資料物件總數」（schema + 表 +
欄位 + 索引 加在一起）、欄位總計（與欄位數重複）、函式／預存程序數（Postgres 裡幾乎
永遠是 0）。

## 路由

| 方法 | 路徑 | 說明 |
| --- | --- | --- |
| GET | `/plugins/dsh-dbhub/status` | 連線狀態（不含秘密）：`ok`、`mcp_host`、`credential_ref`、`fetched_at`；失敗時回 `stage` + `error` + `tried` |
| GET | `/plugins/dsh-dbhub/dashboard` | `backend.objects`（物件統計）+ `backend.assets`（體積、空表、覆蓋率、最後統計） |
| POST | `/plugins/dsh-dbhub/export` | 匯出連線設定到剪貼板。**三道防**：只接受 POST、必須帶 `X-DSH-Dbhub: export` 標頭、`DSH_DBHUB_NO_EXPORT=1` 可整個關掉 |

## 檔案

```
dsh-dbhub/
├── package.json           # dsh.bundle.patch + dsh.client 宣告 + icon + meta
├── cordis.patch.yml       # insert 一行（無秘密）
├── icon.svg
├── lib/
│   ├── index.js           # host：/status + /dashboard + /export
│   ├── storage.js         # 遮蔽金鑰 → BDD storage/dbhub → 連線設定（含剝引號）
│   ├── mcp.js             # MCP 客戶端 + 物件統計 + 資產指標（只讀 SQL）
│   └── client.js          # browser：側欄項目 + 面板
├── scripts/live-check.cjs # 真打 storage，看設定拿不拿得到
├── test/run-all.js        # 離線測試（32 項）
└── README.md
```

## 驗證

```sh
node test/run-all.js         # 離線檢查（含整條 storage→MCP→JSON 的假鏈路）
node scripts/live-check.cjs  # 真打 storage，看設定拿不拿得到（不印秘密）
```

測試裡有兩道防護：

- **憑證不外洩**：拿本機憑證檔的值去比對這個套件的所有檔案；還有 email 個資掃描。
- **SQL 只讀**：所有跑出去的 SQL 必須是 SELECT，且不得含 INSERT/UPDATE/DELETE/DROP/
  ALTER/TRUNCATE/CREATE。

## 踩過的坑

1. **client.js 一個字都不要寫 `module.exports`** —— 瀏覽器裡的 `module` 是唯讀的，
   嚴格模式下賦值會讓整支腳本中斷，外掛就永遠不會註冊（側欄也不會有條目）。
2. **`inject` 不能列尚未 active 的相依** —— 那會讓整個外掛 park。`locale` 用
   `ctx.inject(['locale'], …)` 延遲解析。
3. **storage 記錄在重建時會回 500** —— 那不是請求形狀的問題，是服務端的一瞬故障；
   過一陣子再試就好（`GET` 與空 body 的 POST 都可能正常）。

## 排序

側欄條目用 `order: 99999`，排在 `dsh-kestra`（`order: 100000`）**前面**。

## 安裝

```sh
dsh plugin --profile web add ./cordis-plugins/dsh-dbhub
```

（`install_bundle` 亦可；兩者都會把 profile 依賴寫成 `link:`，所以工作區改完
client 半就地熱更新、host 半重啟即生效。）
