import { test, expect, fakeSupabase, makeTrade } from './fixtures'

/** «Итоги месяца» (владелец 12.12.2026): кнопка в шапке «Статистики», 1–10 числа окно открывается само один раз; на телефоне нет */
const at = (d: string) => new Date(`${d}T09:00:00Z`).toISOString()
const novTrades = () => [
  makeTrade(0, { entry_at: at('2026-11-03'), exit_at: at('2026-11-03'), pnl: 300, symbol: 'ETHUSDT' }),
  makeTrade(1, { entry_at: at('2026-11-04'), exit_at: at('2026-11-04'), pnl: -120, trade_mistakes: [{ tag_id: 's2' }], stop_loss: null }),
  makeTrade(2, { entry_at: at('2026-11-05'), exit_at: at('2026-11-05'), pnl: -30, trade_mistakes: [{ tag_id: 's2' }] }),
  makeTrade(3, { entry_at: at('2026-10-10'), exit_at: at('2026-10-10'), pnl: 50 }),
]

test.describe('итоги месяца на компьютере', () => {
  test.skip(({ isMobile }) => isMobile, 'на телефоне итогов нет')
  // здесь проверяем само окно — заставку (она при «уменьшить движение» не играет) проверяет отдельный тест ниже
  test.use({ reducedMotion: 'reduce' })

  test('2 декабря окно с итогами ноября открывается само — один раз', async ({ page, db }) => {
    await page.clock.setFixedTime(new Date('2026-12-02T10:00:00Z'))
    db.usage.plan = 'pro'
    db.listNames = ['Пробой уровня', 'Ранний вход']
    db.trades = novTrades()
    db.recapAuto = true
    await fakeSupabase(page, db)
    await page.goto('dashboard')
    const dialog = page.locator('dialog[data-recap]')
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('heading', { name: /Итоги ноября/ })).toBeVisible()
    await expect(dialog.locator('[data-recap-total]')).toHaveText(/\+150,00\s\$/)
    // сравнение с октябрём: 150 − 50
    await expect(dialog).toContainText(/\+100,00\s\$ к октябрю/)
    await expect(dialog).toContainText('Что сработало')
    await expect(dialog).toContainText('Во что обошлось')
    await expect(dialog.locator('[data-recap-line]').filter({ hasText: 'Самая дорогая ошибка' })).toContainText(/Ранний вход · −150,00\s\$/)
    await expect(dialog.locator('[data-recap-line]').filter({ hasText: 'Без стопа' })).toContainText(/1 сделка · −120,00\s\$/)
    await expect(dialog.locator('[data-recap-insight]')).toContainText('Без ошибки «Ранний вход»')
    // кривая во всю ширину, мышь её не «мотает»: ни карточек по датам и сделкам, ни линзы (владелец 23.12.2026)
    const curve = dialog.locator('[data-recap-curve]')
    await expect(curve).toBeVisible()
    const box = await curve.boundingBox()
    for (const [x, y] of [[0.5, 56], [0.3, 160], [0.8, 200]]) {
      await page.mouse.move(box!.x + box!.width * x, box!.y + box!.height - y)
      await expect(dialog.locator('[data-curve-card]')).toHaveCount(0)
    }
    // строк «нет» больше нет — пустое просто не показывается
    await expect(dialog.locator('[data-recap-line]').filter({ hasText: /нет$/ })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    // второй раз само не открывается, но кнопка в шапке — есть
    await page.reload()
    await expect(page.locator('[data-recap-button]')).toBeVisible()
    await expect(page.locator('[data-recap-button]')).toContainText(/Итоги ноября\s*\+150,00\s\$/)
    await page.waitForTimeout(500)
    await expect(dialog).toBeHidden()
    await page.locator('[data-recap-button]').click()
    await expect(dialog).toBeVisible()
    // листаем в октябрь и назад; в декабрь — «месяц ещё идёт», сделок нет
    await dialog.getByRole('button', { name: 'Предыдущий месяц' }).click()
    await expect(dialog.locator('[data-recap-total]')).toHaveText(/\+50,00\s\$/)
    await dialog.getByRole('button', { name: 'Следующий месяц' }).click()
    await dialog.getByRole('button', { name: 'Следующий месяц' }).click()
    await expect(dialog).toContainText('месяц ещё идёт')
    await expect(dialog.locator('[data-recap-empty]')).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Следующий месяц' })).toBeDisabled()
  })

  test('после 10-го числа само не открывается', async ({ page, db }) => {
    await page.clock.setFixedTime(new Date('2026-12-12T10:00:00Z'))
    db.usage.plan = 'pro'
    db.trades = novTrades()
    db.recapAuto = true
    await fakeSupabase(page, db)
    await page.goto('dashboard')
    await expect(page.locator('[data-recap-button]')).toBeVisible()
    await page.waitForTimeout(500)
    await expect(page.locator('dialog[data-recap]')).toHaveCount(0)
  })

  test('Basic видит итог и самую дорогую ошибку, остальное — на Pro', async ({ page, db }) => {
    await page.clock.setFixedTime(new Date('2026-12-02T10:00:00Z'))
    db.listNames = ['Пробой уровня', 'Ранний вход']
    db.trades = novTrades()
    db.recapAuto = true
    await fakeSupabase(page, db)
    await page.goto('dashboard')
    const dialog = page.locator('dialog[data-recap]')
    await expect(dialog.locator('[data-recap-total]')).toBeVisible()
    await expect(dialog.locator('[data-upgrade]')).toBeVisible()
    await expect(dialog).not.toContainText('Лучшая сделка')
    await expect(dialog).not.toContainText('Без стопа')
    await expect(dialog.locator('[data-recap-line]').filter({ hasText: 'Самая дорогая ошибка' })).toContainText('Ранний вход')
  })
})

test.describe('заставка «Кривая месяца»', () => {
  test.skip(({ isMobile }) => isMobile, 'на телефоне итогов нет')

  test('кнопка светится до первого открытия, заставка — при каждом открытии, Esc пропускает, «Заставка» — повтор', async ({ page, db }) => {
    await page.clock.setFixedTime(new Date('2026-12-02T10:00:00Z'))
    db.usage.plan = 'pro'
    db.trades = novTrades()
    db.recapAuto = true
    await fakeSupabase(page, db)
    // само не открываем: 12-е число
    await page.clock.setFixedTime(new Date('2026-12-12T10:00:00Z'))
    await page.goto('dashboard')
    const button = page.locator('[data-recap-button]')
    await expect(button).toHaveAttribute('data-fresh', '')
    await button.click()
    const intro = page.locator('[data-recap-intro]')
    await expect(intro).toBeVisible()
    await expect(intro.getByRole('heading', { name: 'Итоги ноября 2026' })).toBeVisible()
    // кривая, точки трёх дней, подписи лучшего и худшего дня
    await expect(intro.locator('[data-ri-line]')).toBeVisible()
    await expect(intro.locator('circle.ri-dot')).toHaveCount(3)
    await expect(intro.locator('[data-ri-callout="best"]')).toContainText(/\+300,00\s\$/)
    await expect(intro.locator('[data-ri-callout="worst"]')).toContainText(/−120,00\s\$/)
    await expect(button).not.toHaveAttribute('data-fresh', '')
    await page.keyboard.press('Escape')
    const dialog = page.locator('dialog[data-recap]')
    await expect(intro).toHaveCount(0)
    await expect(dialog.locator('[data-recap-total]')).toHaveText(/\+150,00\s\$/)
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    // второй раз — снова заставка (владелец 23.12.2026: «всегда первым шла заставка»)
    await button.click()
    await expect(intro).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(intro).toHaveCount(0)
    await expect(dialog.locator('[data-recap-total]')).toBeVisible()
    // «Заставка» — повтор; доигрывает сама и открывает окно
    await dialog.locator('[data-recap-replay]').click()
    await expect(intro).toBeVisible()
    await expect(intro.locator('[data-recap-intro-total]')).toHaveText(/\+150,00\s\$/, { timeout: 12_000 })
    await expect(dialog.locator('[data-recap-total]')).toBeVisible({ timeout: 12_000 })
  })
})

/** «Итоги года» (владелец 23.12.2026): 31 декабря открываются сами, кривая, 12 месяцев, сколько сделок, самая дорогая ошибка */
const yearTrades = () => [
  makeTrade(0, { entry_at: at('2025-08-10'), exit_at: at('2025-08-10'), pnl: 100 }),
  makeTrade(1, { entry_at: at('2026-02-10'), exit_at: at('2026-02-10'), pnl: 500, symbol: 'SOLUSDT' }),
  makeTrade(2, { entry_at: at('2026-05-04'), exit_at: at('2026-05-04'), pnl: -200, symbol: 'SOLUSDT', trade_mistakes: [{ tag_id: 's2' }] }),
  makeTrade(3, { entry_at: at('2026-09-05'), exit_at: at('2026-09-05'), pnl: 60, symbol: 'ETHUSDT' }),
  ...novTrades().slice(0, 3).map((t, i) => ({ ...t, id: `y${i}` })),
]

test.describe('итоги года на компьютере', () => {
  test.skip(({ isMobile }) => isMobile, 'на телефоне итогов нет')

  test('31 декабря открываются сами один раз; месяц — нажатием на столбик, «Год» — обратно', async ({ page, db }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date('2026-12-31T10:00:00Z'))
    db.usage.plan = 'pro'
    db.listNames = ['Пробой уровня', 'Ранний вход']
    db.trades = yearTrades()
    db.recapAuto = true
    await fakeSupabase(page, db)
    await page.goto('dashboard')
    const dialog = page.locator('dialog[data-recap]')
    await expect(dialog.getByRole('heading', { name: 'Итоги года 2026' })).toBeVisible()
    // 500 − 200 + 60 + 300 − 120 − 30
    await expect(dialog.locator('[data-recap-total]')).toHaveText(/\+510,00\s\$/)
    await expect(dialog).toContainText(/\+410,00\s\$ к 2025 году/)
    await expect(dialog).toContainText('3 из 4')
    await expect(dialog.locator('[data-recap-line]').filter({ hasText: 'Самая дорогая ошибка' })).toContainText(/Ранний вход · 3 сделки · −350,00\s\$/)
    await expect(dialog.locator('[data-recap-line]').filter({ hasText: 'Лучший месяц' })).toContainText(/Февраль · \+500,00\s\$/)
    // с февраля (первая сделка) по декабрь
    await expect(dialog.locator('[data-year-month]')).toHaveCount(11)
    await dialog.locator('[data-year-month="2026-05"]').hover()
    await expect(dialog.locator('[data-year-card]')).toContainText(/Май\s*−200,00\s\$/)
    await expect(dialog.locator('[data-year-month="2026-03"]')).toBeDisabled()
    await dialog.locator('[data-year-month="2026-11"]').click()
    await expect(dialog.getByRole('heading', { name: 'Итоги ноября 2026' })).toBeVisible()
    await dialog.getByRole('radio', { name: 'Год' }).click()
    await expect(dialog.getByRole('heading', { name: 'Итоги года 2026' })).toBeVisible()
    await dialog.getByRole('button', { name: 'Предыдущий год' }).click()
    await expect(dialog.locator('[data-recap-total]')).toHaveText(/\+100,00\s\$/)
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await page.reload()
    await expect(page.locator('[data-year-button]')).toContainText(/Итоги 2026\s*\+510,00\s\$/)
    await page.waitForTimeout(500)
    await expect(dialog).toBeHidden()
  })

  test('январь: сначала год, следом месяц сам не лезет; в другое время кнопки года нет', async ({ page, db }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date('2027-01-03T10:00:00Z'))
    db.usage.plan = 'pro'
    db.trades = [...yearTrades(), makeTrade(9, { entry_at: at('2026-12-10'), exit_at: at('2026-12-10'), pnl: 40 })]
    db.recapAuto = true
    await fakeSupabase(page, db)
    await page.goto('dashboard')
    const dialog = page.locator('dialog[data-recap]')
    await expect(dialog.getByRole('heading', { name: 'Итоги года 2026' })).toBeVisible()
    await page.keyboard.press('Escape')
    await page.waitForTimeout(500)
    await expect(dialog).toBeHidden()
    // следующий заход — итоги декабря
    await page.reload()
    await expect(dialog.getByRole('heading', { name: 'Итоги декабря 2026' })).toBeVisible()
    await page.clock.setFixedTime(new Date('2027-02-15T10:00:00Z'))
    await page.reload()
    await expect(page.locator('[data-recap-button]')).toBeVisible()
    await expect(page.locator('[data-year-button]')).toHaveCount(0)
  })

  test('заставка года: доигрывает до итога и открывает окно; сделок за год нет — без неё', async ({ page, db }) => {
    await page.clock.setFixedTime(new Date('2026-12-12T10:00:00Z'))
    db.usage.plan = 'pro'
    db.listNames = ['Пробой уровня', 'Ранний вход']
    db.trades = yearTrades()
    await fakeSupabase(page, db)
    await page.goto('dashboard')
    await page.locator('[data-recap-button]').click()
    await page.keyboard.press('Escape')
    const dialog = page.locator('dialog[data-recap]')
    await dialog.getByRole('radio', { name: 'Год' }).click()
    const intro = page.locator('[data-year-intro]')
    await expect(intro.getByRole('heading', { name: 'Итоги года 2026' })).toBeVisible()
    await expect(intro.locator('[data-year-intro-total]')).toHaveText(/\+510,00\s\$/, { timeout: 15_000 })
    await expect(intro.locator('[data-year-kpi]').filter({ hasText: 'Сделок' })).toContainText('6')
    await expect(intro.locator('[data-year-kpi]').filter({ hasText: 'Дороже всего обошлось' })).toContainText(/Ранний вход −350,00\s\$/)
    await expect(dialog.locator('[data-year-curve]')).toBeVisible({ timeout: 15_000 })
    await expect(intro).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Предыдущий год' }).click()
    await dialog.getByRole('button', { name: 'Предыдущий год' }).click()
    await expect(dialog.locator('[data-recap-empty]')).toBeVisible()
    await expect(intro).toHaveCount(0)
  })
})

test.describe('печать месяца в PDF', () => {
  test.skip(({ isMobile }) => isMobile, 'на телефоне итогов нет')
  test.use({ reducedMotion: 'reduce' })

  test('«PDF» — один белый лист А4: итог, кривая, календарь, сделки; даже в тёмной теме', async ({ page, db }) => {
    await page.clock.setFixedTime(new Date('2026-12-12T10:00:00Z'))
    await page.addInitScript(() => {
      localStorage.setItem('cj-theme-v2', 'dark')
      ;(window as unknown as { printed: number }).printed = 0
      window.print = () => void (window as unknown as { printed: number }).printed++
    })
    db.usage.plan = 'pro'
    db.listNames = ['Пробой уровня', 'Ранний вход']
    // 40 сделок — все на лист не влезут
    db.trades = [
      ...novTrades(),
      ...Array.from({ length: 40 }, (_, i) =>
        makeTrade(10 + i, { entry_at: at(`2026-11-${String(6 + (i % 22)).padStart(2, '0')}`), exit_at: at(`2026-11-${String(6 + (i % 22)).padStart(2, '0')}`), pnl: i % 3 ? 40 + i : -25 - i, symbol: i % 2 ? 'BTCUSDT' : 'SOLUSDT' }),
      ),
    ]
    await fakeSupabase(page, db)
    await page.goto('dashboard')
    await page.locator('[data-recap-button]').click()
    const dialog = page.locator('dialog[data-recap]')
    await dialog.getByRole('button', { name: 'Сохранить итоги месяца в PDF или распечатать' }).click()
    const sheet = page.locator('[data-print-sheet]')
    await expect(sheet).toHaveAttribute('data-fit', /\d+/)
    await expect.poll(() => page.evaluate(() => (window as unknown as { printed: number }).printed)).toBe(1)
    await expect(page).toHaveTitle('CryptoHex — Итоги ноября 2026')
    // лист — отдельно от окна: при печати видно только его, белый
    await page.emulateMedia({ media: 'print' })
    await expect(dialog).toBeHidden()
    await expect(sheet).toBeVisible()
    expect(await sheet.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(255, 255, 255)')
    await expect(sheet.locator('[data-sheet-total]')).toHaveText(/\+\d[\d\s]*,\d\d\s\$/)
    await expect(sheet).toContainText('Календарь')
    await expect(sheet.locator('[data-sheet-day]').first()).toBeVisible()
    await expect(sheet).toContainText('Что сработало')
    await expect(sheet).toContainText('Во что обошлось')
    // сделок больше, чем влезает: часть на листе, остальное — «и ещё N»
    const fit = Number(await sheet.getAttribute('data-fit'))
    expect(fit).toBeGreaterThan(5)
    expect(fit).toBeLessThan(43)
    await expect(sheet.locator('[data-sheet-trade]')).toHaveCount(fit)
    await expect(sheet.locator('[data-sheet-more]')).toHaveText(`и ещё ${43 - fit}, полный список — в дневнике`)
    // ровно одна страница
    const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true })
    if (process.env.PDF_OUT) (await import('node:fs')).writeFileSync(process.env.PDF_OUT, pdf)
    expect(pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g)).toHaveLength(1)
    // печать закончилась — лист убран, заголовок вкладки прежний
    await page.emulateMedia({ media: 'screen' })
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
    await expect(sheet).toHaveCount(0)
    await expect(page).not.toHaveTitle(/Итоги ноября/)
  })
})

test('на телефоне итогов нет', async ({ page, db, isMobile }) => {
  test.skip(!isMobile, 'только телефон')
  await page.clock.setFixedTime(new Date('2026-12-02T10:00:00Z'))
  db.trades = novTrades()
  db.recapAuto = true
  await fakeSupabase(page, db)
  await page.goto('dashboard')
  await expect(page.getByRole('heading', { name: 'Статистика' })).toBeVisible()
  await page.waitForTimeout(500)
  await expect(page.locator('[data-recap-button]')).toHaveCount(0)
  await expect(page.locator('dialog[data-recap]')).toHaveCount(0)
})
