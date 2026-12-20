import { test, expect, fakeSupabase, makeTrade } from './fixtures'

// с page.clock проверки «исчезло» — через expect.poll(count); время — fastForward (runFor гоняет все кадры анимаций — медленно)
// подсказка у пилюли тарифа (PlanNudge, 20.12.2026): при открытии приложения, не чаще раза в 10 часов, на 6 секунд;
// выключается в «Настройки → Оформление»; только на широком экране (пилюля — в верхней полосе)
const HOURS_10 = 10 * 60 * 60 * 1000

test.describe('подсказка у тарифа', () => {
  test.beforeEach(({ page }) => test.skip((page.viewportSize()?.width ?? 0) < 768, 'пилюля тарифа — в верхней полосе от 768px'))

  test('Basic: при открытии всплывает на 6 секунд; снова — только через 10 часов; «Выбрать тариф» → подписка', async ({ page, db }) => {
    db.planNudge = true
    db.trades = [makeTrade(1)]
    await page.clock.install()
    await fakeSupabase(page, db)
    await page.goto('dashboard')
    const nudge = page.locator('[data-plan-nudge]')
    const pill = page.getByRole('button', { name: /^Тариф:/ })
    await expect(pill).toBeVisible()
    await page.clock.fastForward(2_000)
    await expect(nudge).toBeVisible()
    await expect(nudge).toContainText('Пусть сделки пишутся сами')
    await expect(nudge).toContainText('От 10,58 $ в месяц')
    await page.clock.fastForward(6_500)
    await expect.poll(() => nudge.count()).toBe(0)
    // открыл сайт ещё раз — 10 часов не прошло, подсказки нет
    await page.reload()
    await expect(pill).toBeVisible()
    await page.clock.fastForward(60_000)
    await expect.poll(() => nudge.count()).toBe(0)
    // сайт открыт 10 часов — показ ещё раз
    await page.clock.fastForward(HOURS_10)
    await expect(nudge).toBeVisible()
    await nudge.getByRole('link', { name: 'Выбрать тариф' }).click({ force: true })
    await expect(page).toHaveURL(/settings#plan/)
    await expect.poll(() => nudge.count()).toBe(0)
  })

  test('«✕» закрывает; в «Оформлении» можно выключить совсем', async ({ page, db }) => {
    db.planNudge = true
    await page.clock.install()
    await fakeSupabase(page, db)
    await page.goto('dashboard')
    const nudge = page.locator('[data-plan-nudge]')
    await expect(page.getByRole('button', { name: /^Тариф:/ })).toBeVisible()
    await page.clock.fastForward(2_000)
    await nudge.getByRole('button', { name: 'Закрыть' }).click({ force: true })
    await expect.poll(() => nudge.count()).toBe(0)

    await page.goto('settings#appearance')
    const row = page.locator('[data-nudge-setting]')
    await expect(row).toContainText('Подсказка о тарифе')
    const sw = row.getByRole('switch')
    await expect(sw).toBeChecked()
    await row.locator('label').click()
    await expect(sw).not.toBeChecked()
    // 10 часов прошло, сайт открыли снова — выключено, подсказки нет
    await page.clock.fastForward(HOURS_10)
    await page.goto('dashboard')
    await expect(page.getByRole('button', { name: /^Тариф:/ })).toBeVisible()
    await page.clock.fastForward(60_000)
    await expect.poll(() => nudge.count()).toBe(0)
  })

  test('платный Pro без срока — подсказки нет', async ({ page, db }) => {
    db.planNudge = true
    db.usage.plan = 'pro'
    await page.clock.install()
    await fakeSupabase(page, db)
    await page.goto('dashboard')
    await expect(page.getByRole('button', { name: /^Тариф:/ })).toBeVisible()
    await page.clock.fastForward(60_000)
    await expect.poll(() => page.locator('[data-plan-nudge]').count()).toBe(0)
  })
})
