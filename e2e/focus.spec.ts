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

test('удаление сделки — своё окно подтверждения, «Отмена» ничего не удаляет (аудит 04.12.2026, п. 35)', async ({ page, db }) => {
  db.trades = [makeTrade(1)]
  let native = 0
  page.on('dialog', (d) => {
    native++
    void d.dismiss()
  })
  await fakeSupabase(page, db)
  await page.goto('trades/00000000-0000-0000-0000-000000000001')
  await page.getByRole('button', { name: 'Удалить', exact: true }).first().click()
  const ask = page.getByRole('dialog', { name: /Удалить сделку\?/ })
  await expect(ask).toBeVisible()
  await ask.getByRole('button', { name: 'Отмена' }).click()
  await expect(ask).toBeHidden()
  await expect(page).toHaveURL(/\/trades\/0{8}/)
  await page.getByRole('button', { name: 'Удалить', exact: true }).first().click()
  await ask.getByRole('button', { name: 'Удалить' }).click()
  await expect(page).toHaveURL(/\/trades$/)
  expect(native).toBe(0)
})

test('подсказки — примеры, а не значения; депозит «−5» подсвечен (аудит 04.12.2026, п. 38)', async ({ page, db }) => {
  await fakeSupabase(page, db)
  await page.goto('settings#trading')
  await expect(page.getByLabel('Maker (лимитный ордер), %')).toHaveAttribute('placeholder', 'например, 0,02')
  await page.goto('trades/new')
  await expect(page.getByLabel('Пара')).toHaveAttribute('placeholder', 'например, BTCUSDT')
  await page.goto('settings#profile')
  const dep = page.getByLabel('Стартовый депозит, $')
  for (const bad of ['-5', '1e3']) {
    await dep.fill(bad)
    await page.getByRole('button', { name: 'Сохранить' }).first().click()
    await expect(dep).toHaveAttribute('aria-invalid', 'true')
  }
})

test.describe('на английском', () => {
  test.use({ lang: 'en' })
  test('подсказки с точкой, а не русской запятой', async ({ page, db }) => {
    await fakeSupabase(page, db)
    await page.goto('settings#trading')
    await expect(page.getByLabel('Maker (limit order), %')).toHaveAttribute('placeholder', 'e.g. 0.02')
  })
})

test('текст не мельче 12 px: стрелки сортировки, буквы монет без логотипа (аудит 04.12.2026, п. 39)', async ({ page, db }) => {
  db.trades = [makeTrade(0, { symbol: 'ZZZUSDT' }), makeTrade(1), makeTrade(2)]
  await fakeSupabase(page, db)
  for (const path of ['trades?sort=pnl&dir=asc', 'dashboard', 'analysis']) {
    await page.goto(path)
    await expect(page.locator('main')).toBeVisible()
    await page.waitForTimeout(600)
    const tiny = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('main *')]
        .filter((el) => !(el instanceof SVGElement) && !el.closest('svg') && el.offsetParent !== null)
        .filter((el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()))
        .filter((el) => parseFloat(getComputedStyle(el).fontSize) < 12)
        .map((el) => `${el.tagName}.${el.className}: ${el.textContent!.trim().slice(0, 20)}`),
    )
    expect(tiny, path).toEqual([])
  }
})

test('«Разбор» на 1440×900: лента со скриншотами не выталкивает таблицу за экран (аудит 04.12.2026, п. 44)', async ({ page, db, isMobile }) => {
  test.skip(isMobile, 'раскладка компьютера')
  await page.setViewportSize({ width: 1440, height: 900 })
  db.listNames = ['Пробой уровня', 'Отбой']
  db.trades = Array.from({ length: 12 }, (_, i) => {
    const id = `00000000-0000-0000-0000-${String(i).padStart(12, '0')}`
    return makeTrade(i, {
      setup_id: i % 2 ? 's1' : 's2',
      trade_screenshots: [{ id: `sh${i}`, trade_id: id, path: `11111111-1111-1111-1111-111111111111/t/${i}.webp`, sort_order: 0, created_at: '' }],
    })
  })
  await fakeSupabase(page, db)
  await page.goto('analysis')
  const row = page.locator('[data-shot="analysis-table"] tbody tr').first()
  await expect(row).toBeVisible()
  const box = await row.boundingBox()
  expect(box!.y + box!.height).toBeLessThanOrEqual(900)
})
