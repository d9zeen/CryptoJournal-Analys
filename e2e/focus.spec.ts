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
