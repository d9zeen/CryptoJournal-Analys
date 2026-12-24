import { expect, fakeSupabase, makeTrade, test, UID, type FakeDb } from './fixtures'
import type { Page } from '@playwright/test'

/**
 * Окошко в углу: что принесла синхронизация с биржей.
 * «Новая сделка» (владелец 24.12.2026: «чтобы, когда приходит новая сделка, приходила такая уведа»).
 * «Пришёл плюс к PnL, хотя я сделок не закрывал» (владелец 24.12.2026): синхронизация дописала старый спот.
 * Окошко в углу говорит, что добавилось, за какие даты и сколько это в PnL.
 */
const at = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()

function prepare(db: FakeDb) {
  db.usage = { plan: 'pro_plus', trades_created: 1, trade_limit: null }
  db.connections = [{ id: 'c1', exchange: 'bybit', label: null, api_key: 'AbCdEf123456', last_sync_at: at(1), cursor_at: at(1), last_error: null, created_at: at(60) }]
  // история спота уже загружена до вчера: синхронизация — секунда, а не два года окнами
  db.spotCursors = { c1: at(1) }
  db.trades = [
    makeTrade(1, { source: 'api', external_id: 'o:1', symbol: 'JUPUSDT', entry_at: at(3), exit_at: at(2), pnl: 300, created_at: at(2) }),
    makeTrade(2, { source: 'api', external_id: 'o:2', symbol: 'BTCUSDT', entry_at: at(2), exit_at: at(1.5), pnl: 200, created_at: at(1.5) }),
  ]
}
const fills = (day: number) => {
  const base = { connection_id: 'c1', asset: 'HYPE', quote: 'USDT', fee: 0, fee_asset: null, qty: 100 }
  return [
    { ...base, external_id: 'bb:b1', side: 'buy', price: 30, at: at(day + 5) },
    { ...base, external_id: 'bb:b2', side: 'sell', price: 39, at: at(day) },
  ]
}
const toast = (page: Page) => page.locator('[data-activity]')

test('старый спот пришёл с биржи: окошко объясняет, откуда изменился PnL; закрыли — больше не появляется', async ({ page, db }) => {
  prepare(db)
  db.spotFills = fills(150)
  await fakeSupabase(page, db)
  await page.goto('dashboard')
  await expect(toast(page)).toContainText('Добавлена старая сделка', { timeout: 20_000 })
  const row = toast(page).locator('[data-activity-item="late"]')
  await expect(row).toContainText('Bybit · Спот')
  await expect(row).toContainText('+900,00 $')
  await expect(row).toContainText('1 сделка')
  await expect(toast(page)).toContainText('В календаре она на своей дате')
  // PnL в «Статистике» и правда вырос на эту сумму: 500 + 900; ещё 98 — свежая сделка поддельной биржи, она в окошке отдельно
  await expect(page.getByText('+1 498,00 $').first()).toBeVisible({ timeout: 20_000 })
  // само не закрывается: объяснение не пропадает (обычная загрузка уходит через 8 секунд)
  await page.waitForTimeout(8500)
  await expect(row).toBeVisible()
  // на форме сделки окошка нет — там оно закрывало бы «Сохранить»
  await page.goto('trades/new')
  await expect(page.getByRole('heading', { name: 'Новая сделка' })).toBeVisible()
  await expect(toast(page)).toHaveCount(0)
  await page.goto('calendar')
  await toast(page).getByRole('button', { name: 'Закрыть' }).click()
  await expect(toast(page)).toHaveCount(0)
  const asked = page.waitForResponse((r) => r.url().includes('source=eq.api'))
  await page.reload()
  await asked
  await expect(page.getByRole('heading', { name: 'Календарь' }).first()).toBeVisible()
  await expect(toast(page)).toHaveCount(0)
})

test('записал сервер, пока сайт был закрыт: «Посмотреть сделки» открывает их рынок', async ({ page, db }) => {
  prepare(db)
  db.connections![0].last_sync_at = new Date().toISOString()
  const spot = (i: number, day: number, pnl: number) => makeTrade(i, { source: 'api', market_type: 'spot', side: 'long', external_id: `s:${i}`, symbol: 'HYPEUSDT', entry_at: at(day + 3), exit_at: at(day), pnl, created_at: at(0.01) })
  db.trades.push(spot(3, 150, 900), spot(4, 120, -100))
  await fakeSupabase(page, db)
  await page.goto('dashboard')
  await expect(toast(page)).toContainText('Добавлены старые сделки')
  await expect(toast(page)).toContainText('2 сделки')
  await expect(toast(page)).toContainText('+800,00 $')
  await toast(page).getByRole('link', { name: 'Посмотреть сделки' }).click()
  await expect(page).toHaveURL(/\/trades\?market=spot$/)
  await expect(page.locator('[data-coin-chip="HYPE"]')).toHaveCount(2)
  await expect(toast(page)).toHaveCount(0)
})

test('новая сделка с биржи: монета, сторона, результат; пока человека нет — ждёт, потом уходит сама и не возвращается', async ({ page, db }) => {
  test.setTimeout(60_000) // дважды ждём по десять секунд
  prepare(db)
  await fakeSupabase(page, db)
  await page.goto('dashboard')
  const row = toast(page).locator('[data-activity-item="fresh"]')
  await expect(row).toHaveCount(1, { timeout: 20_000 })
  await expect(toast(page).getByRole('heading')).toHaveText('Новая сделка')
  await expect(row.locator('[data-coin-chip="ETH"]')).toBeVisible()
  await expect(row).toContainText('Bybit · Short')
  await expect(row).toContainText('+98,00 $')
  // сделка уже и в PnL: 500 + 98
  await expect(page.getByText('+598,00 $').first()).toBeVisible()
  // никто не трогал мышь — висит дольше десяти секунд
  await page.waitForTimeout(10_500)
  await expect(row).toBeVisible()
  await page.mouse.move(300, 300)
  await page.mouse.move(320, 320)
  await expect(toast(page)).toHaveCount(0, { timeout: 12_000 })
  const asked = page.waitForResponse((r) => r.url().includes('source=eq.api'))
  await page.reload()
  await asked
  await expect(page.getByText('+598,00 $').first()).toBeVisible()
  await expect(toast(page)).toHaveCount(0)
})

test('мышь на окошке — «Новая сделка» не уходит; ✕ закрывает сразу', async ({ page, db }) => {
  prepare(db)
  await fakeSupabase(page, db)
  await page.goto('dashboard')
  const row = toast(page).locator('[data-activity-item="fresh"]')
  await expect(row).toHaveCount(1, { timeout: 20_000 })
  await page.mouse.move(300, 300)
  await row.hover()
  await page.waitForTimeout(10_500)
  await expect(row).toBeVisible()
  await toast(page).getByRole('button', { name: 'Закрыть' }).click()
  await expect(toast(page)).toHaveCount(0)
})

test('пока сайт был закрыт, сервер записал пять новых: три строки, «и ещё 2 сделки», общий итог; строка открывает сделку', async ({ page, db }) => {
  prepare(db)
  db.connections![0].last_sync_at = new Date().toISOString()
  await page.addInitScript(([k, v]) => localStorage.getItem(k) ?? localStorage.setItem(k, v), [`cj-new-seen:${UID}`, at(1.2)])
  for (let i = 0; i < 5; i++) db.trades.push(makeTrade(10 + i, { source: 'api', external_id: `n:${i}`, symbol: 'SOLUSDT', side: 'short', entry_at: at(1), exit_at: at(0.5 - i * 0.05), pnl: i === 0 ? -30 : 10 * i, created_at: at(0.1) }))
  await fakeSupabase(page, db)
  await page.goto('dashboard')
  await expect(toast(page).getByRole('heading')).toHaveText('5 новых сделок')
  const rows = toast(page).locator('[data-activity-item="fresh"]')
  await expect(rows).toHaveCount(3)
  await expect(rows.first()).toContainText('+40,00 $')
  await expect(toast(page).locator('[data-activity-total]')).toHaveText(/и ещё 2 сделки.*Всего.*\+70,00\s\$/)
  await rows.first().click()
  await expect(page).toHaveURL(/\/trades\/[^/?]+$/)
  await expect(toast(page)).toHaveCount(0) // на странице сделки окошка нет — там кнопки формы
})

test('вкладка была скрыта, сделку записал сервер: вернулись — окошко и PnL на экране уже с ней', async ({ page, db }) => {
  prepare(db)
  db.connections![0].last_sync_at = new Date().toISOString()
  await fakeSupabase(page, db)
  const asked = page.waitForResponse((r) => r.url().includes('source=eq.api'))
  await page.goto('dashboard')
  await asked
  await expect(page.getByText('+500,00 $').first()).toBeVisible()
  await expect(toast(page)).toHaveCount(0)
  db.trades.push(makeTrade(3, { source: 'api', external_id: 'o:3', symbol: 'SOLUSDT', entry_at: at(0.1), exit_at: at(0.01), pnl: 50, created_at: new Date().toISOString() }))
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await expect(toast(page).locator('[data-activity-item="fresh"]')).toContainText('+50,00 $')
  await expect(page.getByText('+550,00 $').first()).toBeVisible()
})

test('первый раз в этом браузере: записанное раньше — не новость', async ({ page, db }) => {
  prepare(db)
  db.connections![0].last_sync_at = new Date().toISOString()
  db.trades.push(makeTrade(3, { source: 'api', external_id: 'o:3', symbol: 'SOLUSDT', entry_at: at(0.5), exit_at: at(0.3), pnl: 50, created_at: at(0.2) }))
  await fakeSupabase(page, db)
  const asked = page.waitForResponse((r) => r.url().includes('source=eq.api'))
  await page.goto('dashboard')
  await asked
  await expect(page.getByText('+550,00 $').first()).toBeVisible()
  await expect(toast(page)).toHaveCount(0)
})

test('старая и новая сразу: сверху новая, ниже — старые с объяснением; новая уходит сама, старые остаются', async ({ page, db }) => {
  prepare(db)
  db.spotFills = fills(150)
  await fakeSupabase(page, db)
  await page.goto('dashboard')
  await expect(toast(page).getByRole('heading')).toHaveText('Новая сделка', { timeout: 20_000 })
  await expect(toast(page).locator('[data-activity-item="fresh"]')).toContainText('+98,00 $')
  await expect(toast(page)).toContainText('Добавлена старая сделка')
  await page.mouse.move(300, 300)
  await page.mouse.move(320, 320)
  await expect(toast(page).locator('[data-activity-item="fresh"]')).toHaveCount(0, { timeout: 12_000 })
  await expect(toast(page).getByRole('heading')).toHaveText('Добавлена старая сделка')
  await expect(toast(page).locator('[data-activity-item="late"]')).toContainText('+900,00 $')
})
