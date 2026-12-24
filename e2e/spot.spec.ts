/** Спот с биржи по ключу — обычные сделки дневника: «Сделки», «Разбор», «Статистика», «Календарь» (24.12.2026) */
import { expect, fakeSupabase, test } from './fixtures'

const HOUR = 3_600_000
const NOW = Date.now()
const exec = (execId: string, symbol: string, side: 'Buy' | 'Sell', qty: string, price: string, hoursAgo: number) => ({
  execId, symbol, side, execQty: qty, execPrice: price, execFee: '0', execTime: String(NOW - hoursAgo * HOUR),
})
const BYBIT = { id: 'c1', exchange: 'bybit', label: null, api_key: 'AbCdEf123456', last_sync_at: null, cursor_at: null, last_error: null, created_at: '2026-11-05T10:00:00Z' }

test('купил и продал целиком — сделка сама во всех разделах; недопроданная — нет; второй раз не пишется', async ({ page, db }) => {
  db.usage = { plan: 'pro_plus', trades_created: 3, trade_limit: null }
  db.trades = []
  db.connections = [{ ...BYBIT }]
  db.bybitSpot = [
    // HYPE: докупка и две продажи — одна сделка, вход 25, выход 30
    exec('h1', 'HYPEUSDT', 'Buy', '10', '20', 60),
    exec('h2', 'HYPEUSDT', 'Buy', '10', '30', 50),
    exec('h3', 'HYPEUSDT', 'Sell', '5', '30', 5),
    exec('h4', 'HYPEUSDT', 'Sell', '15', '30', 4),
    // BTC продан наполовину: остальное на бирже (баланс 0,25) — сделка ещё открыта
    exec('b1', 'BTCUSDT', 'Buy', '0.5', '80000', 40),
    exec('b2', 'BTCUSDT', 'Sell', '0.25', '82000', 3),
  ]
  await fakeSupabase(page, db)
  await page.goto('trades')
  const spot = () => db.trades.filter((t) => t.market_type === 'spot')
  await expect.poll(() => spot().length, { timeout: 20_000 }).toBe(1)
  expect(spot()[0]).toMatchObject({ exchange: 'bybit', symbol: 'HYPEUSDT', side: 'long', entry_price: 25, exit_price: 30, size_usd: 500, pnl: 100, external_id: 's:bb:h1', source: 'api' })

  // «Сделки»: вкладка «Спот»
  await page.locator('[data-market-tabs] [data-market=spot]').click()
  await expect(page.locator('main')).toContainText('HYPE')
  await expect(page.locator('main')).toContainText(/\+100,00\s\$/)
  // «Разбор»: фьючерс того же Bybit (+98 $) и спот — у каждого своя полоса
  await page.goto('analysis')
  const tabs = page.locator('[data-market-tabs]')
  await expect(tabs.locator('[data-market=spot] [data-money]')).toContainText(/\+100,00/)
  await expect(tabs.locator('[data-market=all] [data-money]')).toContainText(/\+198,00/)
  // «Статистика» — вместе
  await page.goto('dashboard')
  await expect(page.locator('main')).toContainText(/\+198,00\s\$/)

  // синхронизация ещё раз (страница открыта заново) — та же сделка второй раз не пишется
  await page.goto('import')
  await page.waitForTimeout(1500)
  expect(spot()).toHaveLength(1)
})

test('история спота записалась не целиком — сделок по ней нет, пока не догрузится', async ({ page, db }) => {
  db.usage = { plan: 'pro_plus', trades_created: 3, trade_limit: null }
  db.trades = []
  db.connections = [{ ...BYBIT }]
  // в базе уже есть покупка и продажа, а остальное записать не удалось
  const row = (external_id: string, side: string, hoursAgo: number) => ({ external_id, asset: 'HYPE', quote: 'USDT', side, qty: 10, price: 20, fee: 0, fee_asset: null, at: new Date(NOW - hoursAgo * HOUR).toISOString() })
  db.spotFills = [row('bb:h1', 'buy', 60), row('bb:h3', 'sell', 5)]
  await fakeSupabase(page, db)
  let broken = true
  await page.route('**/rest/v1/rpc/add_spot_fills', (r) => (broken ? r.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"boom"}' }) : r.fallback()))
  await page.goto('trades')
  await expect.poll(() => db.trades.length, { timeout: 20_000 }).toBe(1)
  await page.waitForTimeout(1500)
  expect(db.trades.filter((t) => t.market_type === 'spot')).toHaveLength(0)
  broken = false
  db.connections[0].last_sync_at = null
  await page.reload()
  await expect.poll(() => db.trades.filter((t) => t.market_type === 'spot').length, { timeout: 20_000 }).toBe(1)
})

test('спот не загрузился — остальные сделки на месте, ошибки у подключения нет', async ({ page, db }) => {
  db.usage = { plan: 'pro_plus', trades_created: 3, trade_limit: null }
  db.trades = []
  db.connections = [{ ...BYBIT }]
  await fakeSupabase(page, db)
  await page.route('**/rest/v1/spot_fills*', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"boom"}' }))
  await page.goto('trades')
  await expect.poll(() => db.trades.length, { timeout: 20_000 }).toBe(1)
  await expect(page.locator('main')).toContainText('ETH')
  expect(db.connections[0].last_error).toBeNull()
})
