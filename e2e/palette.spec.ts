/** Цвета плюса и минуса (26.12.2026): пары в тон темам, «подходят к теме» и своя пара */
import { test, expect, fakeSupabase, makeTrade } from './fixtures'
import type { Page } from '@playwright/test'

const token = (page: Page, k: string) => page.evaluate((x) => getComputedStyle(document.documentElement).getPropertyValue(x).trim(), k)
const strip = (page: Page) => page.locator('[data-shot="palette"]')
const editor = (page: Page) => page.getByRole('dialog', { name: 'Свои цвета' })
const theme = (page: Page, mode: 'light' | 'dark', variant: string) =>
  page.addInitScript(
    ([m, v]) => {
      if (sessionStorage.getItem('theme-set')) return
      sessionStorage.setItem('theme-set', '1')
      localStorage.setItem('cj-theme-v2', m)
      localStorage.setItem(`cj-theme-${m}`, v)
    },
    [mode, variant],
  )

test.beforeEach(async ({ page, db }) => {
  db.usage.plan = 'pro'
  db.trades = Array.from({ length: 12 }, (_, i) => makeTrade(i))
  await fakeSupabase(page, db)
})

test('сверху — пары, которые подходят к теме; сменил оттенок — список другой; выбранная видна всегда', async ({ page, db }) => {
  await theme(page, 'dark', 'honey')
  await page.goto('settings#look')
  const s = strip(page)
  // на янтаре золото и мандарин сливаются с кнопками, винный и рубиновый минус почти не видны
  await expect(s.getByRole('radio')).toHaveCount(6)
  await expect(s.getByRole('radio', { name: 'Циан и вино' })).toHaveCount(0)
  await s.getByRole('button', { name: 'Ещё 5 — к этой теме подходят хуже' }).click()
  await expect(s.getByRole('radio')).toHaveCount(11)
  // с клавиатуры: пара переезжает наверх, фокус — за ней
  await s.getByRole('radio', { name: 'Циан и вино' }).press('Enter')
  await expect.poll(() => db.palette).toBe('cyan_wine')
  await expect(s.getByRole('radio', { name: 'Циан и вино' })).toBeFocused()
  expect(await token(page, '--color-loss')).toBe('#b85c66')
  await s.getByRole('button', { name: /Ещё 4/ }).click()
  await expect(s.getByRole('radio', { name: 'Циан и вино' })).toHaveAttribute('aria-checked', 'true')

  // «Зелёный и серый» — в тон теме: сменил оттенок — у пары другие цвета
  await s.getByRole('radio', { name: 'Зелёный и серый' }).click()
  await expect.poll(() => db.palette).toBe('green_grey')
  const pair = async () => [await token(page, '--color-profit'), await token(page, '--color-loss')]
  expect(await pair()).toEqual(['#a5d989', '#a09383'])
  await page.locator('[data-variant-choice="ink"]').click()
  await expect.poll(pair).toEqual(['#72e2a1', '#939290'])
  // у чернил «Цвет темы и серый» — те же цвета: двух одинаковых плашек нет
  await expect(s.getByRole('radio', { name: 'Цвет темы и серый' })).toHaveCount(0)
  await page.locator('[data-variant-choice="cobalt"]').click()
  await s.getByRole('radio', { name: 'Цвет темы и серый' }).click()
  await expect.poll(() => db.palette).toBe('tone_grey')
  await expect.poll(pair).toEqual(['#93cffe', '#8897a9'])
  await page.locator('[data-variant-choice="ink"]').click()
  await expect(s.getByRole('radio', { name: 'Цвет темы и серый' })).toHaveAttribute('aria-checked', 'true')
  await expect(s.getByRole('radio', { name: 'Зелёный и серый' })).toHaveCount(0)
  await expect(s.getByRole('radio', { name: 'Золото и индиго' })).toBeVisible()
  await expect(s.getByRole('radio', { name: 'Циан и вино' })).toHaveCount(0)
})

test('своя пара: красится сразу, Esc возвращает, «Сохранить» — в профиль, у светлой темы своя светлота', async ({ page, db, isMobile }) => {
  test.skip(isMobile, 'меню цветов — для широкого экрана')
  await theme(page, 'dark', 'cobalt')
  await page.goto('settings#look')
  const before = await token(page, '--color-profit')
  await strip(page).locator('[data-own-new]').click()
  await expect(page).toHaveURL(/\/dashboard$/)
  await expect(editor(page)).toBeVisible()
  await page.locator('[data-cell="8-0"]').click()
  expect(await token(page, '--color-profit')).not.toBe(before)
  await page.keyboard.press('Escape')
  await expect(page).toHaveURL(/\/settings#look$/)
  await expect(editor(page)).toHaveCount(0)
  expect(await token(page, '--color-profit')).toBe(before)
  await expect(page.locator('html')).not.toHaveAttribute('data-palette', /.+/)
  expect(db.palette).toBeUndefined()

  await strip(page).locator('[data-own-new]').click()
  await page.locator('[data-cell="8-0"]').click()
  const plus = await token(page, '--color-profit')
  // нажали на минус на странице — красится он, а плюс прежний
  await page.locator('main .text-down, main .text-loss').first().click()
  await expect(page.locator('[data-theme-part="down"]')).toHaveAttribute('aria-checked', 'true')
  await page.locator('[data-cell="8-0"]').click()
  await expect(editor(page).getByText('Плюс и минус почти одного цвета')).toBeVisible()
  await page.locator('[data-cell="12-0"]').click()
  await expect(editor(page).getByText('Плюс и минус почти одного цвета')).toHaveCount(0)
  expect(await token(page, '--color-profit')).toBe(plus)
  await editor(page).getByRole('button', { name: 'Сохранить' }).click()
  await expect(page).toHaveURL(/\/settings#look$/)
  expect(db.palette).toBe('own')
  expect(db.paletteOwn).toMatch(/^\d+-\d+-\d+:\d+-\d+-\d+$/)
  const own = strip(page).getByRole('radio', { name: 'Свои цвета' })
  await expect(own).toHaveAttribute('aria-checked', 'true')
  const dark = await token(page, '--color-profit')

  // до загрузки данных — уже свои цвета; светлая тема — та же пара, но темнее
  await page.reload()
  expect(await token(page, '--color-profit')).toBe(dark)
  await page.getByRole('radiogroup', { name: 'Тема' }).getByRole('radio', { name: 'Светлая' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await expect.poll(() => token(page, '--color-profit')).not.toBe(dark)

  // готовая пара — и обратно на свою: она не потерялась
  await strip(page).getByRole('radio', { name: 'Классика' }).click()
  await expect.poll(() => db.palette).toBe('classic')
  await expect(page.locator('html')).not.toHaveAttribute('data-palette', /.+/)
  await own.click()
  await expect.poll(() => db.palette).toBe('own')
  await expect(page.locator('html')).toHaveAttribute('data-palette', 'own')
})

test('из-под календаря: «Своя» открывает меню и возвращает в календарь; не сохранилось — причина в меню', async ({ page, isMobile }) => {
  test.skip(isMobile, 'меню цветов — для широкого экрана')
  await page.goto('calendar')
  await strip(page).locator('[data-own-new]').click()
  await expect(editor(page)).toBeVisible()
  await page.route(/\/rest\/v1\/profiles/, (r) => (r.request().method() === 'PATCH' ? r.fulfill({ status: 500, json: { message: 'boom' } }) : r.fallback()))
  await editor(page).getByRole('button', { name: 'Сохранить' }).click()
  await expect(editor(page).getByRole('alert')).toBeVisible()
  await editor(page).getByRole('button', { name: 'Закрыть без сохранения' }).click()
  await expect(page).toHaveURL(/\/calendar$/)
  await expect(page.locator('html')).not.toHaveAttribute('data-palette', /.+/)
})
