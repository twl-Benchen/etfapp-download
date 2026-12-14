/**
 * 櫃買上櫃 ETF 資料轉送 (給 ETFAPP 網頁版的 Worker 讀)。
 *
 * 為什麼要轉送：櫃買 (www.tpex.org.tw) 擋了 Cloudflare 的連線，Worker 抓不到；GitHub 的機器抓得到。
 * 這支腳本只做「抓、挑出 ETF、存檔」，不改內容；解析和檢查都在 Worker 做 (有測試)。
 *
 * 抓四份，各自重試 3 次 (間隔 2、4、8 秒)、20 秒逾時、不跟隨轉址：
 *   quotes     上櫃收盤行情 OpenAPI (成交量含零股，和證交所 STOCK_DAY_ALL 一致；Worker 優先用這份)
 *   quotesWeb  上櫃收盤行情網站版 (只有整張；OpenAPI 壞掉時 Worker 才用)
 *   exright    除權除息預告 OpenAPI
 *   halts      暫停交易 OpenAPI
 * 某一份抓不到：沿用上一版 latest.json 的那一份，並列在 errors。全部抓不到：不寫檔、以失敗結束。
 * 內容 (不算 fetchedAt) 和上一版一樣就不寫檔，workflow 就不會 commit。
 *
 * 輸出：<資料夾>/tpex/latest.json，和 <資料夾>/tpex/<行情日期>.json (每天一份，之後補漏用)。
 * 用法：node tpex-relay.mjs <資料夾>
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const OUT_DIR = process.argv[2]
if (!OUT_DIR) {
  console.error('用法：node tpex-relay.mjs <資料夾>')
  process.exit(2)
}

const ETF_RE = /^00\d{2,4}[A-Z]?$/
const TIMEOUT_MS = 20_000
const RETRY_WAITS = [2_000, 4_000, 8_000]

const URLS = {
  quotes: 'https://www.tpex.org.tw/openapi/v1/tpex_mainboard_daily_close_quotes',
  quotesWeb: 'https://www.tpex.org.tw/www/zh-tw/afterTrading/otc?type=EW&response=json',
  exright: 'https://www.tpex.org.tw/openapi/v1/tpex_exright_prepost',
  halts: 'https://www.tpex.org.tw/openapi/v1/tpex_spendi_history',
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function getJson(url) {
  let last
  for (let attempt = 0; attempt <= RETRY_WAITS.length; attempt++) {
    try {
      const res = await fetch(url, {
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { accept: 'application/json, */*', 'user-agent': 'Mozilla/5.0 (etfapp tpex-relay)' },
      })
      if (res.status !== 200) throw new Error(`HTTP ${res.status}${res.headers.get('location') ? ` → ${res.headers.get('location')}` : ''}`)
      return JSON.parse((await res.text()).trim())
    } catch (e) {
      last = e
      console.log(`  第 ${attempt + 1} 次失敗：${e instanceof Error ? e.message : e}`)
      if (attempt < RETRY_WAITS.length) await sleep(RETRY_WAITS[attempt])
    }
  }
  throw last
}

const isEtf = (code) => ETF_RE.test(String(code ?? '').trim().toUpperCase())

/** 每份資料：抓下來、只留 ETF；格式不對就當失敗 */
const PICK = {
  quotes: (body) => {
    if (!Array.isArray(body)) throw new Error('不是陣列')
    return body.filter((r) => isEtf(r.SecuritiesCompanyCode))
  },
  quotesWeb: (body) => {
    const t = body?.tables?.[0]
    if (!t?.date || !Array.isArray(t.fields) || !Array.isArray(t.data)) throw new Error('沒有 tables[0]')
    return { date: t.date, fields: t.fields, rows: t.data.filter((r) => isEtf(r[0])) }
  },
  exright: (body) => {
    if (!Array.isArray(body)) throw new Error('不是陣列')
    return body.filter((r) => isEtf(r.SecuritiesCompanyCode))
  },
  // 歷史上沒有出現過 ETF，通常是空陣列
  halts: (body) => {
    if (!Array.isArray(body)) throw new Error('不是陣列')
    return body.filter((r) => isEtf(r.SecuritiesCompanyCode))
  },
}

const latestPath = join(OUT_DIR, 'tpex', 'latest.json')
const prev = await readFile(latestPath, 'utf8').then(JSON.parse).catch(() => null)

const out = {
  schema: 1,
  source: '證券櫃檯買賣中心 (www.tpex.org.tw)',
  license: '政府資料開放授權條款第1版',
  fetchedAt: new Date().toISOString(),
  errors: [],
}
let okCount = 0
for (const [key, url] of Object.entries(URLS)) {
  console.log(`抓 ${key}：${url}`)
  try {
    out[key] = PICK[key](await getJson(url))
    okCount++
    const n = Array.isArray(out[key]) ? out[key].length : out[key].rows.length
    console.log(`  ETF ${n} 筆`)
  } catch (e) {
    out[key] = prev?.[key] ?? null
    out.errors.push({ part: key, message: e instanceof Error ? e.message : String(e), keptPrevious: Boolean(prev?.[key]) })
    console.log(`  放棄，${prev?.[key] ? '沿用上一版' : '上一版也沒有'}`)
  }
}

if (okCount === 0) {
  console.error('全部抓不到，不寫檔')
  process.exit(1)
}

const comparable = (o) => JSON.stringify({ ...o, fetchedAt: null })
if (prev && comparable(prev) === comparable(out)) {
  console.log('內容和上一版一樣，不寫檔')
  process.exit(0)
}

// 行情日期 (民國 1151214 → 2026-12-14)；檔名用，取不到就只寫 latest
const roc = String(out.quotes?.[0]?.Date ?? '')
const day = /^\d{7}$/.test(roc) ? `${Number(roc.slice(0, 3)) + 1911}-${roc.slice(3, 5)}-${roc.slice(5, 7)}` : null

await mkdir(join(OUT_DIR, 'tpex'), { recursive: true })
const text = JSON.stringify(out) + '\n'
await writeFile(latestPath, text)
if (day) await writeFile(join(OUT_DIR, 'tpex', `${day}.json`), text)
console.log(`已寫入 tpex/latest.json${day ? `、tpex/${day}.json` : ''} (${text.length} 字元)；errors ${out.errors.length} 筆`)
