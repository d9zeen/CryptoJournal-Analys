/** Календарь прибыли на дашборде: дни месяца, итог недели и месяца, листание месяцев */
import { test, expect, fakeSupabase, makeTrade } from './fixtures'

/**
 * «Сейчас» в поясе профиля (фейковый профиль — Europe/Moscow): календарь показывает месяц по поясу профиля,
 * а не по часам машины с тестами. Иначе в последние часы месяца по UTC тест ждал прошлый месяц (CI 30.11.2026 22:06 UTC = 1 декабря в Москве).
 * Поля даты = время в Москве; день / час сделок ниже — в пределах того же дня и там, и там.
 */
const nowInProfileTz = () => new Date(new Date().toLocaleString('en-US', { timeZone: 'Europe/Moscow' }))

test('календарь прибыли: дни, итоги и листание месяцев', async ({ page, db }) => {
  const now = nowInProfileTz()
  const day = (d: number, h: number) => new Date(now.getFullYear(), now.getMonth(), d, h).toISOString()
  db.trades = [
    makeTrade(1, { entry_at: day(2, 10), exit_at: day(2, 12), pnl: 120 }),
    makeTrade(2, { entry_at: day(2, 13), exit_at: day(2, 15), pnl: -20 }),
    makeTrade(3, { entry_at: day(3, 10), exit_at: day(3, 11), pnl: -50 }),
  ]
  await fakeSupabase(page, db)
  await page.goto('calendar')
  const cal = page.locator('[data-shot="calendar"]')
  await expect(cal).toBeVisible()
  // подпись месяца: «Ноябрь 2026» — с большой буквы и без «г.»
  const label = (d: Date) => {
    const s = new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric' }).format(d).replace(/\s*г\.?$/, '')
    return s.charAt(0).toUpperCase() + s.slice(1)
  }
  await expect(cal.getByText(label(now), { exact: true })).toBeVisible()
  // итог месяца: 3 сделки, 1 в плюс, +50 $ (широкий экран — карточка справа, уже — строка под сеткой); в заголовке суммы нет, в клетке дня — без процента
  const side = (page.viewportSize()?.width ?? 0) >= 1280
  const total = cal.locator('[data-shot="month-total"]')
  if (side) await expect(total).toContainText(/3 сделки · винрейт 33\s%/)
  else {
    await expect(total.getByText('Сделки', { exact: true }).locator('..')).toContainText('3')
    await expect(total.getByText('Винрейт', { exact: true }).locator('..')).toContainText('33')
  }
  await expect(total).toContainText('+50,00 $')
  await expect(cal.getByRole('heading', { name: 'Календарь прибыли', exact: true })).toBeVisible()
  await expect(cal.getByText('Результат', { exact: true })).toHaveCount(0)
  // число сделок в клетке видно на широком экране (на телефоне клетки узкие — только сумма)
  if ((page.viewportSize()?.width ?? 0) >= 1024) await expect(cal.getByText('2 сделки', { exact: true }).first()).toBeVisible()
  await expect(cal.getByText(/2 сделки · \d+ %/)).toHaveCount(0)
  await cal.getByRole('button', { name: 'Следующий месяц' }).click()
  await expect(cal.getByText(label(new Date(now.getFullYear(), now.getMonth() + 1, 1)), { exact: true })).toBeVisible()
  if (side) await expect(total).toContainText('0 сделок')
  else await expect(total.getByText('Сделки', { exact: true }).locator('..')).toContainText('0')
})

test('календарь: только недели месяца и строка «Итог месяца» с max win / max loss', async ({ page, db }) => {
  const at = (d: number) => new Date(Date.UTC(2026, 9, d, 12)).toISOString() // октябрь 2026: 5 недель
  db.trades = [
    makeTrade(0, { pnl: 120, entry_at: at(5), exit_at: at(5) }),
    makeTrade(1, { pnl: -80, entry_at: at(6), exit_at: at(6) }),
    makeTrade(2, { pnl: 40, entry_at: at(20), exit_at: at(20) }),
  ]
  await page.clock.setFixedTime(new Date('2026-10-15T12:00:00Z'))
  await fakeSupabase(page, db)
  await page.goto('calendar')
  const total = page.locator('[data-shot="month-total"]')
  await expect(total.getByText('Итог месяца')).toBeVisible()
  await expect(total.getByText('+80,00 $')).toBeVisible()
  await expect(total.getByText('+120,00 $')).toBeVisible()
  await expect(total.getByText('−80,00 $')).toBeVisible()
})

test('под календарём — выбор палитры: бесплатная сразу перекрашивает и сохраняется, платные на Basic под замком', async ({ page, db }) => {
  await fakeSupabase(page, db)
  await page.goto('calendar')
  const strip = page.locator('[data-shot="calendar"] [data-shot="palette"]')
  await expect(strip.getByText('Цвета плюса и минуса')).toBeVisible()
  await expect(strip.getByRole('link', { name: 'Ещё 8 пар и своя — в Pro' })).toBeVisible()
  await expect(strip.getByRole('radio', { name: 'Зелёный и серый' })).toBeDisabled()
  const patch = page.waitForRequest((r) => r.url().includes('/rest/v1/profiles') && r.method() === 'PATCH')
  await strip.getByRole('radio', { name: 'Бирюза и лосось' }).click()
  expect((await patch).postDataJSON()).toMatchObject({ palette: 'teal_salmon' })
  await expect(page.locator('html')).toHaveAttribute('data-palette', 'teal_salmon')
  await expect.poll(() => db.palette).toBe('teal_salmon')
  await expect(strip.getByRole('radio', { name: 'Бирюза и лосось' })).toHaveAttribute('aria-checked', 'true')
})

for (const [width, height] of [
  [1440, 900],
  [1920, 1080],
] as const)
  test(`календарь ${width}px: «Итог месяца» первой карточкой справа, низ колонки ≈ низ календаря, палитра под календарём`, async ({ page, db, isMobile }) => {
    test.skip(isMobile, 'на телефоне «Итог месяца» под сеткой, панели — ниже календаря')
    await page.setViewportSize({ width, height })
    const now = nowInProfileTz()
    db.trades = Array.from({ length: 16 }, (_, i) => {
      const at = new Date(now.getFullYear(), now.getMonth(), 1 + (i % 9), 12).toISOString()
      return makeTrade(i, { entry_at: at, exit_at: at, pnl: i % 2 ? 140 + i * 31.5 : -(90 + i * 11.2) })
    })
    await fakeSupabase(page, db)
    await page.goto('calendar')
    const cal = page.locator('[data-shot="calendar"]')
    const panel = cal.locator('[data-shot="calendar-panel"]')
    const total = panel.locator('[data-shot="month-total"]')
    await expect(total).toBeVisible()
    await expect(cal.locator('[data-shot="month-total"]')).toHaveCount(1) // под сеткой строки больше нет
    await expect(total).toHaveClass(/border-primary/)
    await expect(total).toContainText('16 сделок · винрейт 50')
    await expect(total.getByText('Лучшая сделка', { exact: true })).toBeVisible()
    await expect(total.getByText('Худшая сделка', { exact: true })).toBeVisible()
    // первая карточка — над «Торговые дни»
    expect(await panel.locator('section').first().getAttribute('data-shot')).toBe('month-total')
    await expect(cal.locator('section').first().locator('[data-shot="palette"]')).toBeVisible()
    // низ последней карточки = низ календаря (ждём конца анимации появления — она сдвигает карточки)
    const last = panel.locator('section').last()
    const gap = async () => {
      const g = (await cal.locator('section').first().boundingBox())!
      const l = (await last.boundingBox())!
      return Math.abs(g.y + g.height - (l.y + l.height))
    }
    await expect.poll(gap, { message: 'низ календаря и правой колонки' }).toBeLessThanOrEqual(2)
    // последняя карточка — «Пары месяца» + серия
    expect(await last.getAttribute('data-shot')).toBe('month-pairs')
    await expect(last.locator('[data-shot="month-streak"] li')).toHaveCount(10)
    const p = (await panel.boundingBox())!
    expect(p.width).toBeLessThanOrEqual(320)
    expect(Math.round((await cal.locator('[data-shot="weekday-chart"]').boundingBox())!.height)).toBe(176)
  })

test('календарь на телефоне: «Итог месяца» — сразу под сеткой', async ({ page, db }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const now = nowInProfileTz()
  db.trades = [makeTrade(0, { entry_at: new Date(now.getFullYear(), now.getMonth(), 2, 12).toISOString(), exit_at: new Date(now.getFullYear(), now.getMonth(), 2, 12).toISOString() })]
  await fakeSupabase(page, db)
  await page.goto('calendar')
  const grid = page.locator('[data-shot="calendar"] section').first()
  await expect(grid.locator('[data-shot="month-total"]')).toBeVisible()
  await expect(page.locator('[data-shot="calendar-panel"] [data-shot="month-total"]')).toHaveCount(0)
})

test.describe('календарь: «Сегодня», будущие дни, панель дня и заметка', () => {
  const at = (d: string, h = 12) => new Date(`${d}T${String(h).padStart(2, '0')}:00:00Z`).toISOString()
  test.beforeEach(async ({ page, db }) => {
    await page.clock.setFixedTime(new Date('2026-11-12T12:00:00Z'))
    db.trades = [
      makeTrade(0, { entry_at: at('2026-11-04', 9), exit_at: at('2026-11-04', 10), pnl: 120, symbol: 'BTCUSDT' }),
      makeTrade(1, { entry_at: at('2026-11-04', 11), exit_at: at('2026-11-04', 13), pnl: -20, symbol: 'ETHUSDT' }),
      makeTrade(2, { entry_at: at('2026-11-06'), exit_at: at('2026-11-06'), pnl: 55 }),
    ]
  })

  test('«Сегодня» видна только на другом месяце и возвращает на текущий', async ({ page, db }) => {
    await fakeSupabase(page, db)
    await page.goto('calendar')
    const cal = page.locator('[data-shot="calendar"]')
    await expect(cal.getByText('Ноябрь 2026', { exact: true })).toBeVisible()
    await expect(cal.getByRole('button', { name: 'Сегодня' })).toHaveCount(0)
    await cal.getByRole('button', { name: 'Предыдущий месяц' }).click()
    await cal.getByRole('button', { name: 'Предыдущий месяц' }).click()
    await expect(cal.getByText('Сентябрь 2026', { exact: true })).toBeVisible()
    await cal.getByRole('button', { name: 'Сегодня' }).click()
    await expect(cal.getByText('Ноябрь 2026', { exact: true })).toBeVisible()
    await expect(cal.getByRole('button', { name: 'Сегодня' })).toHaveCount(0)
    // будущие дни — серые (пунктир, без прозрачности — текст читаемый) и не нажимаются
    await expect(cal.locator('[data-future]').first()).toHaveClass(/border-dashed/)
    await expect(cal.locator('[data-future]').first()).toHaveCSS('opacity', '1')
    await expect(cal.locator('button[data-day="2026-11-20"]')).toHaveCount(0)
  })

  test('клик по дню — панель: итог, сделки, ссылка в список; Esc и клик вне закрывают', async ({ page, db }) => {
    db.usage = { plan: 'pro_plus', trades_created: 3, trade_limit: null }
    await fakeSupabase(page, db)
    await page.goto('calendar')
    await page.locator('button[data-day="2026-11-04"]').click()
    const panel = page.getByRole('dialog', { name: /04\.11\.2026/ })
    await expect(panel).toBeVisible()
    await expect(panel.locator('[data-day-total]')).toHaveText(/\+100,00\s\$/)
    await expect(panel.getByRole('link', { name: /BTC/ })).toHaveAttribute('href', /\/trades\/00000000-0000-0000-0000-000000000000$/)
    await expect(panel.getByRole('link', { name: /ETH/ })).toBeVisible()
    await expect(panel.getByRole('link', { name: 'Открыть в списке сделок →' })).toHaveAttribute('href', /\/trades\?day=2026-11-04$/)
    await page.keyboard.press('Escape')
    await expect(panel).toBeHidden()
    // пустой прошедший день тоже открывается (заметку можно оставить и без сделок); клик вне панели закрывает
    await page.locator('button[data-day="2026-11-03"]').click()
    const empty = page.getByRole('dialog', { name: /03\.11\.2026/ })
    await expect(empty.getByText('В этот день сделок нет.')).toBeVisible()
    // клик в верхний левый угол экрана — вне панели (на компьютере она справа, на телефоне — лист снизу)
    await page.mouse.click(8, 8)
    await expect(empty).toBeHidden()
  })

  test('заметка дня на Pro Plus сохраняется', async ({ page, db }) => {
    db.usage = { plan: 'pro_plus', trades_created: 3, trade_limit: null }
    await fakeSupabase(page, db)
    await page.goto('calendar')
    await page.locator('button[data-day="2026-11-04"]').click()
    const panel = page.getByRole('dialog', { name: /04\.11\.2026/ })
    const note = panel.getByLabel('Заметка дня')
    await note.fill('План: только пробои. Итог: два стопа, без FOMO.')
    await expect(panel.getByText(/^\d+ \/ 2000$/)).toBeVisible()
    await panel.getByRole('button', { name: 'Сохранить заметку' }).click()
    await expect.poll(() => db.dayNotes?.['2026-11-04']).toBe('План: только пробои. Итог: два стопа, без FOMO.')
    // открыть заново — текст на месте
    await page.keyboard.press('Escape')
    await page.locator('button[data-day="2026-11-04"]').click()
    await expect(page.getByRole('dialog').getByLabel('Заметка дня')).toHaveValue('План: только пробои. Итог: два стопа, без FOMO.')
  })

  test('на Basic заметка заблокирована, под ней — предложение Pro Plus', async ({ page, db }) => {
    await fakeSupabase(page, db)
    await page.goto('calendar')
    await page.locator('button[data-day="2026-11-04"]').click()
    const panel = page.getByRole('dialog', { name: /04\.11\.2026/ })
    await expect(panel.getByLabel('Заметка дня')).toBeDisabled()
    await expect(panel.getByText('Заметки дня — на Pro Plus.')).toBeVisible()
    await expect(panel.getByRole('button', { name: 'Сохранить заметку' })).toHaveCount(0)
  })

  test('мини-календарь на «Статистике» открывает календарь на этот день', async ({ page, db }) => {
    await fakeSupabase(page, db)
    await page.goto('dashboard')
    const mini = page.locator('[data-shot="mini-calendar"]')
    await expect(mini.getByRole('heading', { name: /ноябрь 2026/i })).toBeVisible()
    // только цвет и число, без сумм
    await expect(mini).not.toContainText('$')
    await mini.locator('a[data-day="2026-11-04"]').click()
    await expect(page).toHaveURL(/\/calendar\?day=2026-11-04$/)
    await expect(page.getByRole('dialog', { name: /04\.11\.2026/ })).toBeVisible()
  })
})
