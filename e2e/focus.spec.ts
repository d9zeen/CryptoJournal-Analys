import { test, expect, fakeSupabase, makeTrade } from './fixtures'

/** Аудит 04.12.2026, п. 29: окно закрыли — фокус возвращается туда, откуда его открыли (а не на body) */
test('панель дня: Esc — фокус снова на клетке дня', async ({ page, db }) => {
  db.trades = [makeTrade(0, { pnl: 120, entry_at: '2026-10-05T12:00:00Z', exit_at: '2026-10-05T12:00:00Z' })]
  await page.clock.setFixedTime(new Date('2026-10-15T12:00:00Z'))
  await fakeSupabase(page, db)
  await page.goto('calendar')
  const cell = page.locator('[data-day="2026-10-05"]')
  await cell.focus()
  await page.keyboard.press('Enter')
  const panel = page.locator('[data-shot="day-panel"]')
  await expect(panel).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  await expect(cell).toBeFocused()
})

test('панель биржи: клик мимо закрывает, фокус на карточке биржи', async ({ page, db }, info) => {
  test.skip(info.project.name !== 'desktop', 'на телефоне панель — лист на весь экран, мимо не кликнуть')
  await fakeSupabase(page, db)
  await page.goto('import')
  const card = page.locator('[data-exchanges] [data-exchange="bybit"]')
  await card.focus()
  await page.keyboard.press('Enter')
  const panel = page.locator('dialog[data-panel="bybit"]')
  await expect(panel).toBeVisible()
  await page.mouse.click(20, 450) // слева от панели — подложка окна
  await expect(panel).toHaveCount(0)
  await expect(card).toBeFocused()
})

test('меню тарифа: Esc — фокус на пилюле тарифа', async ({ page, db }, info) => {
  test.skip(info.project.name !== 'desktop', 'пилюля тарифа — в верхней полосе меню (от 768px)')
  await fakeSupabase(page, db)
  await page.goto('dashboard')
  const pill = page.getByRole('button', { name: /^Тариф:/ })
  await pill.click()
  await expect(pill).toHaveAttribute('aria-expanded', 'true')
  await page.keyboard.press('Escape')
  await expect(pill).toHaveAttribute('aria-expanded', 'false')
  await expect(pill).toBeFocused()
})

/** Аудит 04.12.2026, п. 31: доступность */
test('подсказка поля связана с полем (aria-describedby) — диктор читает её вместе с полем', async ({ page, db }) => {
  await fakeSupabase(page, db)
  await page.goto('settings#profile')
  await expect(page.getByLabel('Часовой пояс')).toHaveAccessibleDescription('Используется для статистики по часам и дням недели.')
})

test('окно скриншота: есть название, фокус внутри, Esc — фокус обратно на миниатюру', async ({ page, db }) => {
  const shot = (n: number) => ({ id: `sh${n}`, trade_id: '00000000-0000-0000-0000-000000000001', path: `11111111-1111-1111-1111-111111111111/t/${n}.webp`, sort_order: n, created_at: '' })
  db.trades = [makeTrade(1, { trade_screenshots: [shot(1), shot(2)] })]
  await fakeSupabase(page, db)
  await page.goto('trades/00000000-0000-0000-0000-000000000001')
  const thumb = page.locator('button.aspect-video').first()
  await thumb.click()
  const viewer = page.getByRole('dialog', { name: /Скриншот графика/ })
  await expect(viewer).toBeVisible()
  await expect(viewer.getByRole('button', { name: 'Закрыть' })).toBeFocused()
  // Tab не уходит под окно
  for (let i = 0; i < 5; i++) await page.keyboard.press('Tab')
  expect(await viewer.evaluate((el) => el.contains(document.activeElement))).toBe(true)
  await page.keyboard.press('Escape')
  await expect(viewer).toHaveCount(0)
  await expect(thumb).toBeFocused()
})

test('таблица кривой капитала: сделку открывают с клавиатуры', async ({ page, db }) => {
  db.trades = Array.from({ length: 3 }, (_, i) => makeTrade(i))
  await fakeSupabase(page, db)
  await page.goto('dashboard')
  await page.getByRole('button', { name: 'Таблица сделок' }).click()
  const dialog = page.getByRole('dialog', { name: 'Таблица сделок' })
  const link = dialog.locator('tbody tr').first().getByRole('link')
  await link.focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/trades\/0{8}-/)
})

test('заголовок вкладки — название страницы на языке сайта (аудит 04.12.2026, п. 32)', async ({ page, db }) => {
  await fakeSupabase(page, db)
  await page.goto('trades')
  await expect(page).toHaveTitle('Сделки · CryptoHex')
  await page.goto('calendar')
  await expect(page).toHaveTitle('Календарь · CryptoHex')
})
