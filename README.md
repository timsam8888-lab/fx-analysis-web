# FX-analysis 公開網頁版

外匯技術分析網頁，提供 EUR/USD、USD/JPY 與 GBP/USD 的 1分、5分、30分、1小時、4小時、日線、週線 K 線及 SMA 20／50 移動平均線。

- **線上網址**：https://timsam8888-lab.github.io/fx-analysis-web/
- **功能特色**：
  - 7 種週期即時切換（`1分`、`5分`、`30分`、`1時`、`4時`、`日線`、`週線`）
  - 滑鼠移動時十字線與右側價格軸自動鎖定該根 K 線收盤價
  - SMA 20／SMA 50 均線開關（無游標圓點干擾）
  - **免金鑰即時行情（預設）**：EUR/USD、GBP/USD 直連 Kraken **WebSocket 即時串流（每 1 秒平滑更新、內建異常插針過濾）**，USD/JPY 直連 Twelve Data 真實銀行間報價（每 10 秒查詢）
  - **OANDA v20 專業即時行情**：支援免費 OANDA Practice 模擬帳號與 Live 正式帳號 Token（僅存於本機瀏覽器），**每 1 秒**增量更新、< 1 秒延遲、全貨幣對完整券商級資料庫
  - 亦支援 **Twelve Data** 個人免費 API Key 與離線**示範資料**模式
