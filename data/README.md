四個商品的 HistData MetaTrader M1 CSV，每個 ZIP 含一個商品。時間沿用固定 EST（UTC−5），最新資料為 2026-11-13。

WTIUSD 缺 2024 年、2025 年與 2026 年 1–5 月。各商品起訖日期及筆數見 coverage.csv，檔案校驗值見 SHA256SUMS。

[原始資料來源 HistData](https://www.histdata.com/download-free-forex-historical-data/)

## 下載與還原

WTIUSD 可直接下載完整 ZIP。XAUUSD、XAGUSD、BCOUSD 的 ZIP 已依序切成 `.part00`、`.part01` 等檔案。下載同商品的全部分段後，依檔名順序以二進位方式合併。例如：

```sh
cat XAUUSD_M1_MetaTrader_2010-2026.zip.part[0-9][0-9] > XAUUSD_M1_MetaTrader_2010-2026_merged.zip
```

`SHA256SUMS` 列出四份原始 ZIP 的 SHA-256。
