// «Пригласите друга» (0049): строка в карточке подписки, ссылка, регистрация по ней
import { test, expect, fakeSupabase } from './fixtures'

test('строка «Пригласите друга»: ссылка, копирование, цифры', async ({ page, db, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  db.referral = { code: 'AB12CD34', invited: 3, rewarded: 1 }
  await fakeSupabase(page, db)
  await page.goto('settings#account')
  const row = page.locator('[data-settings-block="plan"] [data-invite]')
  await expect(row).toBeVisible()
  await expect(row.getByRole('heading', { name: 'Пригласите друга' })).toBeVisible()
  await expect(row.locator('[data-invite-url]')).toHaveValue(/\/register\?ref=AB12CD34$/)
  await expect(row.locator('[data-invite-stats]')).toHaveText('По ссылке пришли: 3 · засчитано: 1')
  await row.locator('[data-invite-copy]').click()
  await expect(row.locator('[data-invite-copy]')).toHaveText('Скопировано')
  if (process.env.SHOT) await row.screenshot({ path: process.env.SHOT })
})

test('без функции в базе строки нет', async ({ page, db }) => {
  await fakeSupabase(page, db)
  await page.goto('settings#account')
  await expect(page.locator('[data-settings-block="plan"]')).toBeVisible()
  await expect(page.locator('[data-invite]')).toHaveCount(0)
})

test('регистрация по ссылке: подсказка и код уходит в базу', async ({ page, db }) => {
  db.confirmEmail = true
  await fakeSupabase(page, db, { signedIn: false })
  await page.goto('register?ref=ab12cd34')
  await expect(page.locator('[data-invited]')).toHaveText('Вас пригласили: +7 дней Pro Plus к пробным, всего 14 дней.')
  await page.getByLabel('Почта').fill('friend@test.dev')
  await page.getByLabel('Пароль', { exact: true }).fill('Secret-pass-123')
  await page.getByLabel('Повторите пароль').fill('Secret-pass-123')
  await page.getByRole('button', { name: 'Создать аккаунт' }).click()
  await expect(page.locator('[data-check-email]')).toBeVisible()
  expect((db.authCalls ?? []).find((c) => c.path === '/auth/v1/signup')?.body).toMatchObject({ data: { ref: 'AB12CD34' } })
})
