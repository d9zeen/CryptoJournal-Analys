/** «Сообщить о проблеме» (0048): форма в окошке «Поддержка» и список в админке */
import { test, expect, fakeSupabase } from './fixtures'

const wide = (page: import('@playwright/test').Page) => (page.viewportSize()?.width ?? 0) >= 768

test('написал о проблеме: уходят текст, страница и браузер; закрыл окошко — черновик на месте', async ({ page, db }) => {
  test.skip(!wide(page), 'на телефоне поддержка — в «Настройки → Аккаунт»')
  await fakeSupabase(page, db)
  await page.goto('trades?side=long')
  const btn = page.locator('[data-shot="nav-capsule"] [data-support-menu]')
  await btn.click()
  const panel = page.locator('[data-support-panel]')
  await panel.locator('[data-support-report]').click()
  const text = panel.getByLabel('Что не работает?')
  await expect(text).toBeFocused()
  const send = panel.getByRole('button', { name: 'Отправить' })
  await expect(send).toBeDisabled()
  await text.fill('Фильтр Long показывает и шорты')
  // «Назад» — фокус на той же строке, текст не пропал
  await panel.getByRole('button', { name: 'Назад' }).click()
  await expect(panel.locator('[data-support-report]')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(text).toHaveValue('Фильтр Long показывает и шорты')
  // закрыл по Esc и открыл снова — сразу форма, текст на месте
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  await btn.click()
  await expect(text).toHaveValue('Фильтр Long показывает и шорты')
  await send.click()
  await expect(panel.locator('[data-report-sent]')).toContainText('Отправлено')
  await expect(panel.locator('[data-report-sent]')).toContainText('напишем на')
  expect(db.reportCalls).toHaveLength(1)
  expect(db.reportCalls![0].p_text).toBe('Фильтр Long показывает и шорты')
  expect(db.reportCalls![0].p_page).toBe('/trades?side=long')
  expect(db.reportCalls![0].p_agent).toMatch(/Chrome \d+ · .+ · \d+×\d+/)
  await page.keyboard.press('Enter')
  await expect(panel).toHaveCount(0)
  await expect(btn).toBeFocused()
  // следующее открытие — снова «Чем помочь?»
  await btn.click()
  await expect(panel).toContainText('Чем помочь?')
  // своё сообщение со статусом; админ поменял статус — при следующем открытии видно
  const mine = panel.locator('[data-my-reports]')
  await expect(mine).toContainText('Фильтр Long показывает и шорты')
  await expect(mine.locator('[data-report-status]')).toHaveText('На рассмотрении')
  db.myReports![0].status = 'working'
  await btn.click()
  await expect(panel).toHaveCount(0)
  await btn.click()
  await expect(mine.locator('[data-report-status]')).toHaveText('Увидели, решаем')
})

test('не отправилось — текст не теряется, причина рядом', async ({ page, db }) => {
  test.skip(!wide(page), 'на телефоне поддержка — в «Настройки → Аккаунт»')
  db.reportError = { message: 'REPORT_LIMIT', code: 'P0001' }
  await fakeSupabase(page, db)
  await page.goto('dashboard')
  await page.locator('[data-shot="nav-capsule"] [data-support-menu]').click()
  const panel = page.locator('[data-support-panel]')
  await panel.locator('[data-support-report]').click()
  await panel.getByLabel('Что не работает?').fill('Не грузится')
  await panel.getByRole('button', { name: 'Отправить' }).click()
  await expect(panel).toContainText('За сутки можно отправить 10 сообщений')
  await expect(panel.getByLabel('Что не работает?')).toHaveValue('Не грузится')
  db.reportError = { message: 'boom', code: 'XX000' }
  await panel.getByRole('button', { name: 'Отправить' }).click()
  await expect(panel).toContainText('Не отправилось. Текст на месте')
  db.reportError = undefined
  await panel.getByRole('button', { name: 'Отправить' }).click()
  await expect(panel.locator('[data-report-sent]')).toBeVisible()
})

test('без входа и в демо формы нет — ответить некуда', async ({ page, db }) => {
  await fakeSupabase(page, db, { signedIn: false })
  await page.goto('welcome')
  await page.locator('[data-support-menu]:visible').first().click()
  await expect(page.locator('[data-support-panel] [data-support-telegram]')).toBeVisible()
  await expect(page.locator('[data-support-report]')).toHaveCount(0)
})

test('админка: сообщения с почтой, статус «На рассмотрении — Увидели, решаем — Решено»', async ({ page, db }) => {
  db.isAdmin = true
  db.reports = [
    { id: 'r1', email: 'friend@example.com', text: 'Не открывается календарь\nна вторник', page: '/calendar?day=2026-12-01', agent: 'Chrome 142 · Windows · 1920×969', created_at: '2026-12-22T10:00:00Z', status: 'new' },
    { id: 'r2', email: 'old@example.com', text: 'Старое', page: '/trades', agent: null, created_at: '2026-12-20T10:00:00Z', status: 'solved' },
  ]
  await fakeSupabase(page, db)
  await page.goto('admin')
  const box = page.locator('[data-admin-reports]')
  const open = box.locator('[data-report="new"], [data-report="working"]')
  await expect(open).toHaveCount(1)
  await expect(open).toContainText('Не открывается календарь')
  await expect(open).toContainText('friend@example.com · /calendar?day=2026-12-01 · Chrome 142 · Windows · 1920×969')
  expect(decodeURIComponent((await open.getByRole('link', { name: 'Ответить письмом' }).getAttribute('href')) ?? '')).toContain('friend@example.com')
  const solved = box.locator('[data-report="solved"]')
  await expect(solved).toHaveCount(0)
  await expect(open.getByRole('radio', { name: 'На рассмотрении' })).toBeChecked()
  await open.getByRole('radio', { name: 'Увидели, решаем' }).click()
  await expect(box.locator('[data-report="working"]')).toHaveCount(1)
  await open.getByRole('radio', { name: 'Решено' }).click()
  await expect(box).toContainText('Нерешённых нет.')
  await box.getByRole('button', { name: /Показать решённые/ }).click()
  await expect(solved).toHaveCount(2)
  await solved.filter({ hasText: 'календарь' }).getByRole('radio', { name: 'На рассмотрении' }).click()
  await expect(open).toHaveCount(1)
  // ничего не вылезает за край ни на одной ширине
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
})
