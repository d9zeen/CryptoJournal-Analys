import { test, expect, fakeSupabase } from './fixtures'

// Главная: заставка с глазом (при каждой загрузке главной) и меню-капсула с лампой (владелец 24.12.2026)
test.describe('главная: заставка и меню', () => {
  test('заставка: название, глаз ищет, подпись, улетает в логотип; после обновления — снова', async ({ page, db }) => {
    db.landingIntro = true
    await fakeSupabase(page, db, { signedIn: false })
    await page.goto('')
    const intro = page.locator('[data-landing-intro]')
    await expect(intro).toBeVisible()
    await expect(intro.locator('canvas')).toHaveCount(1)
    // пока идёт — глаз шапки спрятан
    await expect(page.locator('html')).toHaveClass(/landing-intro/)
    await expect(intro).toHaveAttribute('data-step', 'search', { timeout: 4000 })
    await expect(intro.getByText('Ищем ошибки…')).toBeVisible()
    await expect(intro).toHaveAttribute('data-step', 'found', { timeout: 4000 })
    await expect(intro.getByText('Найдите свои ошибки раньше рынка')).toBeVisible()
    await expect(intro).toHaveCount(0, { timeout: 5000 })
    await expect(page.locator('html')).not.toHaveClass(/landing-intro/)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    // обновили страницу — заставка снова
    await page.reload()
    await expect(intro).toBeVisible()
    await page.mouse.click(10, 500)
    await expect(intro).toHaveCount(0, { timeout: 1500 })
    // ушли на вход и вернулись внутри сайта — сразу страница
    await page.locator('header').getByRole('link', { name: 'Войти' }).first().click()
    await expect(page).toHaveURL(/login/)
    await page.goBack()
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(intro).toHaveCount(0)
  })

  test('с #разделом заставка тоже есть, колесо её пропускает и потом крутит страницу', async ({ page, db, isMobile }) => {
    test.skip(isMobile, 'колесо мыши — только компьютер')
    db.landingIntro = true
    await fakeSupabase(page, db, { signedIn: false })
    // обновили страницу на …/#pricing — заставка показывается (владелец 25.12.2026), под ней уже раздел
    await page.goto('#pricing')
    const intro = page.locator('[data-landing-intro]')
    await expect(intro).toBeVisible()
    await page.mouse.move(600, 400)
    const t0 = Date.now()
    await page.mouse.wheel(0, 300)
    await expect(intro).toHaveCount(0, { timeout: 1500 })
    expect(Date.now() - t0).toBeLessThan(1500)
    await expect.poll(() => page.evaluate(() => Math.abs(document.getElementById('pricing')!.getBoundingClientRect().top) < 200)).toBe(true)
    // заставка ушла — колесо снова крутит страницу (раньше её обработчик так и оставался и глотал прокрутку)
    const y0 = await page.evaluate(() => scrollY)
    await page.mouse.wheel(0, 600)
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(y0 + 100)
  })

  test('лампа горит над разделом на экране', async ({ page, db, isMobile }) => {
    test.skip(isMobile, 'капсула — с 1024px')
    await page.setViewportSize({ width: 1440, height: 900 })
    await fakeSupabase(page, db, { signedIn: false })
    await page.goto('')
    const nav = page.locator('[data-landing-nav]')
    await expect(nav).toBeVisible()
    // первый экран — ни один раздел не выбран
    await expect(nav.locator('a[aria-current]')).toHaveCount(0)
    await nav.getByRole('link', { name: 'Тарифы' }).click()
    await expect(page).toHaveURL(/#pricing$/)
    await expect(nav.locator('a[aria-current="location"]')).toHaveAttribute('href', '#pricing')
    await page.locator('#faq').scrollIntoViewIfNeeded()
    await page.evaluate(() => document.getElementById('faq')!.scrollIntoView())
    await expect(nav.locator('a[aria-current="location"]')).toHaveAttribute('href', '#faq')
    // мышь над другим пунктом — лампа переезжает к нему
    await nav.getByRole('link', { name: 'Как это работает' }).hover()
    await expect(nav.getByRole('link', { name: 'Как это работает' })).toHaveAttribute('data-lit', 'true')
    await expect(nav.locator('.nav-lamp')).toHaveAttribute('data-on', 'true')
  })
})
