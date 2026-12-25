/**
 * Страница сделки (25.12.2026, владелец: «давай с чеком»): записанная сделка — чек слева, график и разбор справа; поля ввода — по «Изменить».
 */
import type { Page } from '@playwright/test'
import { expect, fakeSupabase, makeTrade, test } from './fixtures'

const trade = makeTrade(0, { symbol: 'HYPEUSDT', side: 'long', leverage: 5, entry_price: 41.2, exit_price: 43.05, stop_loss: 40.3, size_usd: 1240, fee: 1.36, funding: -0.42, pnl: 53.9, r_multiple: 1.99 })
const lists = { setups: [{ id: 's1', name: 'Пробой', archived: false }], emotions: [], mistake_tags: [{ id: 'm1', name: 'Рано вышел', archived: false }, { id: 'm2', name: 'FOMO', archived: false }] }
const paper = (page: Page) => page.locator('[data-trade-paper]')
/** «Изменить»: на компьютере — в шапке, на телефоне — под чеком */
const edit = (page: Page) => page.getByRole('button', { name: 'Изменить', exact: true })
const text = async (page: Page) => (await paper(page).innerText()).replace(/\s+/g, ' ')

test('чек: строки складываются в итог, штамп ошибки ставится и снимается, полей ввода и нижней полосы нет', async ({ page, db, isMobile }) => {
  db.trades = [trade]
  db.lists = lists as never
  await fakeSupabase(page, db)
  await page.goto(`trades/${trade.id}`)
  await expect(paper(page)).toBeVisible()
  const s = await text(page)
  for (const part of ['HYPE/USDT', 'Long ×5 · Bybit', 'Вход 41,2', 'Выход 43,05', 'Размер 1 240,00 $', 'Маржа 248,00 $', 'Стоп 40,3', 'Цена выросла на 4,49 % +55,68 $', 'Комиссии −1,36 $', 'Фандинг −0,42 $', 'Итого +53,90 $', '+21,7 % к марже · +1,99R'])
    expect(s).toContain(part)
  await expect(page.getByLabel('Цена входа')).toHaveCount(0)
  await expect(page.locator('[data-trade-actions]')).toHaveCount(0)

  await page.getByRole('button', { name: 'Рано вышел' }).click()
  await expect(page.locator('[data-paper-stamps] li')).toHaveText(['Рано вышел'])
  if (!isMobile) await expect(page.locator('[data-trade-actions]')).toBeVisible()
  await page.getByRole('button', { name: 'Рано вышел' }).click()
  await expect(page.locator('[data-paper-stamps]')).toHaveCount(0)
  await expect(page.locator('[data-trade-actions]')).toHaveCount(0)
})

test('«Изменить»: фокус в полях, чек пересчитывается сразу, «Отмена» возвращает как было, «Сохранить» пишет только изменённое', async ({ page, db }) => {
  db.trades = [{ ...trade }]
  await fakeSupabase(page, db)
  await page.goto(`trades/${trade.id}`)
  await edit(page).click()
  await expect(page.getByLabel('Биржа')).toBeFocused()
  await page.getByLabel('Цена выхода').fill('41,2')
  await expect(page.locator('[data-paper-total]')).toHaveText(/−1,78\s\$/)
  expect(await text(page)).toContain('Цена не изменилась 0,00 $')
  await page.getByRole('button', { name: 'Отмена' }).click()
  await expect(page.locator('[data-paper-total]')).toHaveText(/\+53,90\s\$/)
  await expect(page.getByLabel('Цена выхода')).toHaveCount(0)

  await edit(page).click()
  await expect(page.getByLabel('Цена выхода')).toHaveValue('43.05')
  await page.getByLabel('Стоп-лосс').fill('40')
  await page.getByRole('button', { name: 'Сохранить сделку' }).click()
  await expect(page).toHaveURL(/\/trades$/)
  expect(db.trades[0]).toMatchObject({ stop_loss: 40, exit_price: 43.05, pnl: 53.9 })
})

test('заметку пишут сразу, без «Изменить»; ошибка в спрятанном поле — поля открываются сами', async ({ page, db }) => {
  // сумма биржи не сходится с разницей цен — в чеке без процента, просто «До комиссий»
  db.trades = [{ ...trade, pnl: 20, pnl_manual: true, leverage: 5000 }]
  await fakeSupabase(page, db)
  await page.goto(`trades/${trade.id}`)
  expect(await text(page)).toContain('До комиссий +21,78 $')
  await page.getByLabel('Заметка').fill('вышел по плану')
  await page.getByRole('button', { name: 'Сохранить сделку' }).click()
  await expect(page.getByLabel('Плечо')).toHaveAttribute('aria-invalid', 'true')
  await page.getByLabel('Плечо').fill('5')
  await page.getByRole('button', { name: 'Сохранить сделку' }).click()
  await expect(page).toHaveURL(/\/trades$/)
  expect(db.trades[0]).toMatchObject({ note: 'вышел по плану', leverage: 5, pnl: 20 })
})

test('открытая сделка — без итога; «Скрыть суммы» прячет доллары и на чеке; длинный вопрос Polymarket не вылезает', async ({ page, db }) => {
  const open = makeTrade(1, { symbol: 'SOLUSDT', exit_at: null, exit_price: null, pnl: null, r_multiple: null })
  const poly = makeTrade(2, { exchange: 'polymarket', market_type: 'prediction', symbol: 'X', title: 'Will the Federal Reserve cut interest rates by 50 bps after the December 2026 meeting?', entry_price: 0.4, exit_price: 0, size_usd: 50, leverage: 1, fee: 0, funding: 0, pnl: -50 })
  db.trades = [trade, open, poly]
  await fakeSupabase(page, db)
  await page.goto(`trades/${open.id}`)
  await expect(paper(page)).toContainText('сделка открыта')
  await expect(page.locator('[data-paper-total]')).toHaveCount(0)
  await page.goto(`trades/${poly.id}`)
  await expect(paper(page)).toContainText('Will the Federal Reserve')
  expect(await text(page)).toContain('Цена упала на 100 % −50,00 $')
  for (const w of [360, 768, 1024, 1440, 1980]) {
    await page.setViewportSize({ width: w, height: 900 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `ширина ${w}`).toBeLessThanOrEqual(0)
  }
  await page.evaluate(() => localStorage.setItem('cj-hide-amounts', '1'))
  await page.goto(`trades/${trade.id}`)
  await expect(page.locator('[data-paper-total]')).toContainText('••••')
  expect(await text(page)).not.toMatch(/53,90|248,00/)
})

test('компьютер 1980×1000: чек и график рядом, вровень сверху', async ({ page, db, isMobile }) => {
  test.skip(isMobile, 'раскладка широкого экрана')
  await page.setViewportSize({ width: 1980, height: 1000 })
  db.usage = { plan: 'pro_plus', trades_created: 1, trade_limit: null }
  db.trades = [trade]
  await fakeSupabase(page, db)
  await page.goto(`trades/${trade.id}`)
  await expect(page.locator('[data-price-chart]')).toBeVisible()
  await page.waitForTimeout(1500)
  const a = (await paper(page).boundingBox())!
  const b = (await page.locator('[data-trade-chart]').boundingBox())!
  expect(Math.abs(a.y - b.y)).toBeLessThan(3)
  expect(b.x).toBeGreaterThan(a.x + a.width)
  expect(a.y + a.height).toBeLessThan(1000)
})
