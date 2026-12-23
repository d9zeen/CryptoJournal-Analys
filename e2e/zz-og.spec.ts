// Картинка превью ссылки public/og.png (не тест): OG_OUT=public/og.png npx playwright test e2e/zz-og.spec.ts --project=desktop
// Первый экран главной 1200×630: светлая тема, английский (как сайт по умолчанию), глаз открыт и смотрит в центр
import { test, fakeSupabase } from './fixtures'

const OUT = process.env.OG_OUT
test.use({ lang: null })

test('og.png', async ({ browser, db }) => {
  test.skip(!OUT)
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 })
  const page = await ctx.newPage()
  await page.addInitScript(() => {
    try {
      localStorage.setItem('cj-theme-v2', 'light')
      localStorage.setItem('cj-lang', 'en')
    } catch {
      /* нет хранилища */
    }
  })
  await fakeSupabase(page, db, { signedIn: false })
  await page.goto('')
  await page.waitForTimeout(2500)
  // курсор чуть ниже логотипа: глаз проснулся и смотрит вниз-вправо, к заголовку
  await page.mouse.move(420, 260)
  await page.waitForTimeout(700)
  await page.screenshot({ path: OUT! })
  await ctx.close()
})
