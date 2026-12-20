import { test, expect, fakeSupabase, makeTrade } from './fixtures'

// с page.clock проверки «исчезло» — через expect.poll(count); время — fastForward (runFor гоняет все кадры анимаций — медленно)
// подсказка у пилюли тарифа (PlanNudge, 20.12.2026): раз в 30 секунд на 6 секунд; «✕» — до завтра; только на широком экране (пилюля — в верхней полосе)
test.describe('подсказка у тарифа', () => {
  test.beforeEach(({ page }) => test.skip((page.viewportSize()?.width ?? 0) < 768, 'пилюля тарифа — в верхней полосе от 768px'))

  test('Basic: через 30 секунд всплывает на 6 секунд и уходит, потом снова; «Выбрать тариф» → подписка', async ({ page, db }) => {
    db.planNudge = true
    db.trades = [makeTrade(1)]
    await page.clock.install()
    await fakeSupabase(page, db)
    await page.goto('dashboard')
    const nudge = page.locator('[data-plan-nudge]')
    await expect(page.getByRole('button', { name: /^Тариф:/ })).toBeVisible()
    await expect.poll(() => nudge.count()).toBe(0)
    await page.clock.fastForward(30_500)
    await expect(nudge).toBeVisible()
    await expect(nudge).toContainText('Пусть сделки пишутся сами')
    await expect(nudge).toContainText('От 10,58 $ в месяц')
    await page.clock.fastForward(6_500)
    await expect.poll(() => nudge.count()).toBe(0)
    await page.clock.fastForward(30_500)
    await expect(nudge).toBeVisible()
    await nudge.getByRole('link', { name: 'Выбрать тариф' }).click({ force: true })
    await expect(page).toHaveURL(/settings#plan/)
    await expect.poll(() => nudge.count()).toBe(0)
    // до завтра — не показываем
    await page.clock.fastForward(61_000)
    await expect.poll(() => nudge.count()).toBe(0)
  })

  test('«✕» — скрыта до завтра, и после перезагрузки тоже', async ({ page, db }) => {
    db.planNudge = true
    await page.clock.install()
    await fakeSupabase(page, db)
    await page.goto('dashboard')
    const nudge = page.locator('[data-plan-nudge]')
    await expect(page.getByRole('button', { name: /^Тариф:/ })).toBeVisible()
    await page.clock.fastForward(30_500)
    await nudge.getByRole('button', { name: 'Скрыть до завтра' }).click({ force: true })
    await expect.poll(() => nudge.count()).toBe(0)
    await page.reload()
    await expect(page.getByRole('button', { name: /^Тариф:/ })).toBeVisible()
    await page.clock.fastForward(61_000)
    await expect.poll(() => nudge.count()).toBe(0)
  })

  test('платный Pro без срока — подсказки нет', async ({ page, db }) => {
    db.planNudge = true
    db.usage.plan = 'pro'
    await page.clock.install()
    await fakeSupabase(page, db)
    await page.goto('dashboard')
    await expect(page.getByRole('button', { name: /^Тариф:/ })).toBeVisible()
    await page.clock.fastForward(61_000)
    await expect.poll(() => page.locator('[data-plan-nudge]').count()).toBe(0)
  })
})
