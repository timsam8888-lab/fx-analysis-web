# FX-analysis

瀏覽外匯、貴金屬、能源與比特幣的行情。首頁提供多週期 K 線、技術指標、基礎型態掃描、每週大事雷達與手動下單試算。

- [桌面版](https://timsam8888-lab.github.io/fx-analysis-web/)
- [手機版](https://timsam8888-lab.github.io/fx-analysis-web/FX-analysis-phone/)
- [歷史覆盤室](https://timsam8888-lab.github.io/fx-analysis-web/replay.html)支援按日期跳轉、播放 K 線、繪圖及手動模擬下單。

- [五分盤策略組合回測](https://timsam8888-lab.github.io/fx-analysis-web/replay-auto.html)比較金銀、能源和 BTC 在 1–20 天的組合排名。

## 開發

本站由 GitHub Pages 提供服務。修改首頁後，用 `node scripts/build-phone.cjs` 同步手機版 HTML。覆盤的近期五分 K 線存於 `strategy-data` 分支的 `replay-m5` 目錄，由 `replay-candles.yml` 更新。
