/** «Условия использования» и «Возврат средств» (владелец 22.12.2026: оплата не возвращается) — открываются без входа, ссылки в подвале главной */
import { test, expect, fakeSupabase } from './fixtures'

test('условия и возврат открываются без входа, ссылки — в подвале главной и между документами', async ({ page, db }) => {
  await fakeSupabase(page, db)
  await page.goto('welcome')
  const footer = page.locator('footer')
  await footer.getByRole('link', { name: 'Условия использования' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Условия использования' })).toBeVisible()
  await expect(page).toHaveTitle(/Условия использования/)
  await expect(page.locator('main')).toContainText('не даёт инвестиционных советов')
  await page.getByRole('link', { name: 'Возврат средств' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Возврат средств' })).toBeVisible()
  await expect(page.locator('main')).toContainText('оплата подписки не возвращается')
  await expect(page.locator('main')).toContainText('7 дней Pro Plus бесплатно')
  // ни одна строка не вылезает за экран (телефон)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.getByRole('link', { name: 'Данные и безопасность' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Данные и безопасность' })).toBeVisible()
})

test.describe('на английском', () => {
  test.use({ lang: null })
  test('Terms of use и Refund policy', async ({ page, db }) => {
    await fakeSupabase(page, db)
    await page.goto('refund')
    await expect(page.getByRole('heading', { level: 1, name: 'Refund policy' })).toBeVisible()
    await expect(page.locator('main')).toContainText('non-refundable')
    await page.getByRole('link', { name: 'Terms of use' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Terms of use' })).toBeVisible()
  })
})
