import { test, expect, fakeSupabase } from './fixtures'

// Главная: заставка с глазом (раз за сеанс) и меню-капсула с лампой (владелец 24.12.2026)
test.describe('главная: заставка и меню', () => {
  test('заставка: глаз по центру, улетает в логотип, второй раз — нет', async ({ page, db }) => {
    db.landingIntro = true
    await fakeSupabase(page, db, { signedIn: false })
    await page.goto('')
    const intro = page.locator('[data-landing-intro]')
    await expect(intro).toBeVisible()
    await expect(intro.locator('canvas')).toHaveCount(1)
    // пока идёт — глаз шапки спрятан
    await expect(page.locator('html')).toHaveClass(/landing-intro/)
    await expect(intro).toHaveCount(0, { timeout: 5000 })
    await expect(page.locator('html')).not.toHaveClass(/landing-intro/)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    // тот же сеанс — сразу страница
    await page.reload()
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(intro).toHaveCount(0)
  })

  test('заставку можно пропустить нажатием; по ссылке на раздел её нет', async ({ page, db }) => {
    db.landingIntro = true
    await fakeSupabase(page, db, { signedIn: false })
    await page.goto('#pricing')
    await expect(page.locator('#pricing')).toBeAttached()
    await expect(page.locator('[data-landing-intro]')).toHaveCount(0)
    // ссылка на раздел открывает сразу его
    await expect.poll(() => page.evaluate(() => Math.abs(document.getElementById('pricing')!.getBoundingClientRect().top) < 200)).toBe(true)
    await page.evaluate(() => sessionStorage.removeItem('cj-intro-seen'))
    await page.goto(page.url().split('#')[0])
    const intro = page.locator('[data-landing-intro]')
    await expect(intro).toBeVisible()
    const t0 = Date.now()
    await page.mouse.click(10, 500)
    await expect(intro).toHaveCount(0, { timeout: 1500 })
    expect(Date.now() - t0).toBeLessThan(1500)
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
