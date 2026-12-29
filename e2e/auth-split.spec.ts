/** Вход и регистрация в две половины: глаз над формой, живой дневник справа; чек «Принято» после ссылки из письма (29.12.2026) */
import { expect, fakeSupabase, test } from './fixtures'

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
const jwt = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: '11111111-1111-1111-1111-111111111111', exp: 4102444800, role: 'authenticated', aal: 'aal1' })}.c2ln`
/** так Supabase возвращает человека на сайт: со входом в адресе; type=signup — подтвердил почту при регистрации */
const back = (type: string) => `#access_token=${jwt}&expires_at=4102444800&expires_in=3600&refresh_token=r&token_type=bearer${type && `&type=${type}`}`

test('глаз закрывается на пароле и приоткрывается, если пароль показали; почта сразу видна в дневнике рядом', async ({ page, db }) => {
  await fakeSupabase(page, db, { signedIn: false })
  await page.goto('register')
  const eye = page.locator('[data-watching-eye]')
  const says = (v: string) => expect(eye).toHaveAttribute('data-watching-eye', v)
  await says('tagline')
  await page.getByLabel('Почта').fill('trader@gmail.com')
  await says('tagline')
  await page.getByLabel('Пароль', { exact: true }).fill('btc12')
  await says('closed')
  await page.getByRole('button', { name: 'Показать пароль' }).click()
  await says('peek')
  await page.getByRole('button', { name: 'Скрыть пароль' }).click()
  await says('closed')

  const diary = page.locator('[data-register-diary]')
  if ((page.viewportSize()?.width ?? 0) < 1024) {
    // на телефоне дневника нет, страница не шире экрана
    await expect(diary).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
    return
  }
  await expect(diary.getByRole('heading', { name: 'Сделки запишутся сами' })).toBeVisible()
  await expect(diary.locator('[data-diary-email]')).toHaveText('trader@gmail.com')
  await expect(diary).toContainText('Пример на выдуманных сделках')
  // «шторка», из-под которой рисуется кривая, — цвета карточки, а не светлый прямоугольник поверх неё
  const [curtain, card] = await diary.locator('.eq-curtain').evaluate((el) => {
    const bg = (e: Element) => getComputedStyle(e).backgroundColor
    let up = el.parentElement!
    while (bg(up) === 'rgba(0, 0, 0, 0)') up = up.parentElement!
    return [bg(el), bg(up)]
  })
  expect(curtain).toBe(card)
  // сделки приходят по одной
  await expect(diary).toHaveAttribute('data-register-diary', '43')
  // на вход и обратно: глаз и дневник — те же, меняется только форма
  await page.locator('[data-watching-eye] canvas').evaluate((c) => c.setAttribute('data-same', ''))
  await page.getByRole('link', { name: 'Войти' }).click()
  await expect(page.getByRole('heading', { name: 'Вход' })).toBeVisible()
  await expect(page.locator('[data-watching-eye] canvas[data-same]')).toHaveCount(1)
  await expect(diary.getByRole('heading', { name: 'С возвращением' })).toBeVisible()
  await page.getByLabel('Пароль', { exact: true }).fill('secret12')
  await says('closed')
})

test('подтвердил почту: печатается чек, падает штамп «Принято», дальше — дневник', async ({ page, db }) => {
  db.usage = { plan: 'pro_plus', trades_created: 0, trade_limit: null }
  db.planTrial = true
  db.planUntil = new Date(Date.now() + 7 * 86_400_000).toISOString()
  await fakeSupabase(page, db, { signedIn: false })
  await page.goto(`login${back('signup')}`)
  const receipt = page.locator('[data-confirmed]')
  await expect(receipt.getByRole('heading', { name: 'Почта подтверждена' })).toBeVisible()
  await expect(receipt).toContainText('trader@example.com')
  await expect(receipt).toContainText(/Pro Plus до \d{2}\.\d{2}\.20\d{2}/)
  await expect(receipt).toContainText('Потом Basic, без срока')
  await expect(receipt.locator('[data-stamp]')).toHaveText('Принято')
  // вход из адреса не остаётся на виду
  await expect(page).toHaveURL(/\/confirmed$/)
  await receipt.getByRole('link', { name: 'Открыть дневник' }).click()
  await expect(page).toHaveURL(/\/dashboard$/)
  // второй раз чек не выскакивает
  await page.goto('login')
  await expect(page).toHaveURL(/\/dashboard$/)
})

test('чек только после подтверждения почты: вход через Google и старый аккаунт — сразу в дневник', async ({ page, db }) => {
  await fakeSupabase(page, db, { signedIn: false })
  await page.goto(`login${back('')}`)
  await expect(page).toHaveURL(/\/dashboard$/)
  await page.goto('confirmed')
  await expect(page).toHaveURL(/\/dashboard$/)
  await expect(page.locator('[data-confirmed]')).toHaveCount(0)
})

test('чек печатается, даже если профиль не загрузился', async ({ page, db }) => {
  await fakeSupabase(page, db, { signedIn: false })
  await page.route('**/rest/v1/profiles**', (r) => new Promise((ok) => setTimeout(() => ok(r.abort().catch(() => undefined)), 20_000)))
  await page.goto(`login${back('signup')}`)
  await expect(page.locator('[data-stamp]')).toBeVisible()
  await expect(page.locator('[data-confirmed]')).not.toContainText('Basic')
  await expect(page.getByRole('link', { name: 'Открыть дневник' })).toBeVisible()
})
