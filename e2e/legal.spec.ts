/** «Условия использования» и «Возврат средств» (владелец 22.12.2026: оплата не возвращается) — открываются без входа, ссылки в подвале главной */
import { test, expect, fakeSupabase } from './fixtures'
import { WHATS_NEW_LATEST } from '../src/lib/whatsNew'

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

const LATEST_PLUS_DAY = new Date(`${WHATS_NEW_LATEST}T12:00:00Z`).getTime() + 86_400_000

// «Что нового» (23.12.2026): ссылка внизу главной, строка в окошке «Поддержка», точка у «Поддержки», пока не смотрел
test('«Что нового»: без входа из подвала главной; точка у «Поддержки» гаснет, когда страницу открыли', async ({ page, db }) => {
  // точка — только про изменения не старше 30 дней: день теста закреплён сразу после последнего пункта
  await page.clock.setFixedTime(LATEST_PLUS_DAY)
  await fakeSupabase(page, db)
  await page.goto('welcome')
  // на телефоне «Поддержка» — второй строкой под шапкой, на компьютере — в шапке: берём видимую
  const support = page.locator('[data-support-menu]:visible').first()
  await expect(support.locator('[data-whats-new-dot]')).toHaveCount(1)
  await support.click()
  const row = page.locator('[data-support-whats-new]:visible')
  await expect(row).toContainText('Что нового')
  await expect(row).toContainText('последнее —')
  await row.click()
  await expect(page.getByRole('heading', { level: 1, name: 'Что нового' })).toBeVisible()
  await expect(page).toHaveTitle(/Что нового/)
  await expect(page.locator('[data-whats-new]')).toHaveCount(12)
  // у каждого пункта — дата, название и пояснение
  await expect(page.locator('[data-whats-new]').first().locator('time')).toHaveAttribute('datetime', /^\d{4}-\d{2}-\d{2}$/)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  // вернулись на главную — точки больше нет
  await page.goto('welcome')
  await expect(page.locator('[data-support-menu]:visible').first()).toBeVisible()
  await expect(page.locator('[data-whats-new-dot]')).toHaveCount(0)
  // и ссылка в подвале ведёт туда же
  await page.locator('footer').getByRole('link', { name: 'Что нового' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Что нового' })).toBeVisible()
})

test('«Что нового» в приложении: строка в окошке «Поддержка» верхнего меню', async ({ page, db, isMobile }) => {
  test.skip(isMobile, 'на телефоне «Поддержка» — в настройках')
  await page.clock.setFixedTime(LATEST_PLUS_DAY)
  await fakeSupabase(page, db)
  await page.goto('dashboard')
  const support = page.locator('[data-support-menu]')
  await expect(support.locator('[data-whats-new-dot]')).toHaveCount(1)
  await support.click()
  await page.locator('[data-support-whats-new]').click()
  await expect(page.getByRole('heading', { level: 1, name: 'Что нового' })).toBeVisible()
})
