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
    // кривая во всю ширину: у полосы дней — карточка дня, линзы по датам нет
    const curve = dialog.locator('[data-recap-curve]')
    await expect(curve).toBeVisible()
    const box = await curve.boundingBox()
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height - 56)
    await expect(dialog.locator('[data-curve-card="day"]')).toBeVisible()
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
