# ETFAPP 上櫃 ETF 資料 (data 分支)

這個分支只放資料，由 main 分支的 GitHub Actions「櫃買資料轉送」自動更新 (平日台北 17:17、20:17、隔天 07:17)。
App 下載請回 [main 分支](https://github.com/twl-Benchen/etfapp-download)。

- `tpex/latest.json`：最新一份；`tpex/YYYY-MM-DD.json`：每個行情日一份。
- 內容：上櫃 ETF 的收盤行情 (`quotes` OpenAPI 版、`quotesWeb` 網站版)、除權除息預告 (`exright`)、暫停交易 (`halts`)，只挑出 ETF，欄位沒有改。
- **資料來源：證券櫃檯買賣中心 (www.tpex.org.tw)**，依[政府資料開放授權條款第 1 版](https://data.gov.tw/license)轉載。
- 這是給 ETFAPP 網頁版用的非官方轉存，不保證正確、即時或格式不變；需要正式資料請直接使用櫃買中心網站。
