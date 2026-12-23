/** «Своя тема» (23.12.2026): меню поверх «Статистики», каждая часть красится отдельно, сохраняется и стоит до загрузки приложения */
import { test, expect, fakeSupabase, makeTrade } from './fixtures'
import type { Page } from '@playwright/test'

const TOKENS = ['--color-bg', '--color-surface', '--color-text', '--color-primary', '--color-chart', '--color-eye-iris', '--color-profit']
const read = (page: Page) => page.evaluate((list) => Object.fromEntries(list.map((k) => [k, getComputedStyle(document.documentElement).getPropertyValue(k).trim()])), TOKENS)
const editor = (page: Page) => page.getByRole('dialog', { name: 'Своя тема' })
const cell = async (page: Page, id: string) => {
  const b = (await page.locator(`[data-cell="${id}"]`).boundingBox())!
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2)
}

test.beforeEach(async ({ page, db }) => {
  db.trades = Array.from({ length: 6 }, (_, i) => makeTrade(i))
  await fakeSupabase(page, db)
  await page.goto('settings#look')
})

test('открывается без изменения цветов, каждая часть красится одна, «Сохранить» помнит после перезагрузки', async ({ page }) => {
  const html = page.locator('html')
  const before = await read(page)
  await page.locator('[data-custom-theme]').click()
  await expect(editor(page)).toBeVisible()
  await expect(page).toHaveURL(/\/dashboard$/)
  // текст — свой у каждого режима; остальное на глаз то же (точнее — customTheme.test.ts)
  expect((await read(page))['--color-bg'].slice(1, 2)).toBe(before['--color-bg'].slice(1, 2))

  let last = await read(page)
  for (const [part, id, token] of [
    ['buttons', '2-0', '--color-primary'],
    ['chart', '9-0', '--color-chart'],
    ['bg', '9-1', '--color-bg'],
    ['cards', '4-1', '--color-surface'],
    ['logo', '6-0', '--color-eye-iris'],
  ]) {
    await page.locator(`[data-theme-part="${part}"]`).click()
    await cell(page, id)
    await expect(page.locator(`[data-cell="${id}"]`)).toHaveAttribute('data-on', 'true')
    const now = await read(page)
    expect(TOKENS.filter((k) => now[k] !== last[k]), part).toEqual([token])
    last = now
  }
  // меню само не перекрасилось
  expect(await editor(page).evaluate((e) => getComputedStyle(e).getPropertyValue('--color-surface').trim())).not.toBe(last['--color-surface'])

  await editor(page).getByRole('button', { name: 'Сохранить' }).click()
  await expect(page).toHaveURL(/\/settings#look$/)
  await expect(editor(page)).toHaveCount(0)
  await expect(html).toHaveAttribute('data-variant', 'custom')
  await expect(page.locator('[data-custom-theme]')).toHaveAttribute('aria-pressed', 'true')
  expect(await read(page)).toEqual(last)

  // цвета ставит public/theme-init.js — ещё до приложения
  await page.route(/\/assets\/.*\.js/, (r) => r.abort())
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(html).toHaveAttribute('data-variant', 'custom')
  expect(await read(page)).toEqual(last)
  await page.unroute(/\/assets\/.*\.js/)
  await page.reload()

  // готовый оттенок — чистые его цвета; обратно на свою — одним нажатием, без меню
  await page.getByRole('radio', { name: 'Светлая, оттенок 1' }).click()
  await expect(html).toHaveAttribute('data-variant', 'cobalt')
  expect((await read(page))['--color-bg']).toBe('#f2f4f7')
  await page.locator('[data-custom-theme]').click()
  await expect(html).toHaveAttribute('data-variant', 'custom')
  await expect(editor(page)).toHaveCount(0)
  expect(await read(page)).toEqual(last)
  await page.getByRole('button', { name: 'Изменить цвета' }).click()
  await expect(editor(page)).toBeVisible()
})

test('Esc и «Назад» возвращают как было; «Сбросить» — к началу', async ({ page }) => {
  const before = await read(page)
  await page.locator('[data-custom-theme]').click()
  await expect(editor(page)).toBeVisible()
  const opened = await read(page)
  await cell(page, '2-0')
  expect(await read(page)).not.toEqual(opened)
  await editor(page).getByRole('button', { name: 'Сбросить' }).click()
  expect(await read(page)).toEqual(opened)
  await cell(page, '2-0')
  await page.keyboard.press('Escape')
  await expect(page).toHaveURL(/\/settings#look$/)
  await expect(page.locator('html')).not.toHaveAttribute('data-variant')
  expect(await read(page)).toEqual(before)
  await expect(page.locator('[data-custom-theme]')).toBeFocused()

  await page.locator('[data-custom-theme]').click()
  await expect(editor(page)).toBeVisible()
  await cell(page, '2-0')
  await page.goBack()
  await expect(editor(page)).toHaveCount(0)
  await expect.poll(() => read(page)).toEqual(before)
})

test('клавиатура: стрелки в палитре и на полосе; тёмная — со своими красками', async ({ page }) => {
  await page.locator('[data-custom-theme]').click()
  await expect(editor(page)).toBeVisible()
  const grid = page.locator('[data-theme-grid]')
  await cell(page, '3-1')
  await grid.focus()
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('[data-cell="4-1"]')).toHaveAttribute('data-on', 'true')
  const bar = page.locator('[data-theme-bar]')
  await bar.focus()
  await page.keyboard.press('End')
  await expect(bar).toHaveAttribute('aria-valuenow', '100')
  const light = await read(page)
  await editor(page).getByRole('radio', { name: 'Тёмная' }).click()
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', 'light')
  expect((await read(page))['--color-primary']).not.toBe(light['--color-primary'])
  await editor(page).getByRole('radio', { name: 'Светлая' }).click()
  expect(await read(page)).toEqual(light)
})

test('нажатие на страницу выбирает часть и не уводит со «Статистики»; меню не вылезает за экран', async ({ page, isMobile }) => {
  await page.locator('[data-custom-theme]').click()
  await expect(editor(page)).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Статистика' })).toBeVisible()
  const b = (await editor(page).boundingBox())!
  const v = page.viewportSize()!
  expect(b.x).toBeGreaterThanOrEqual(0)
  expect(b.x + b.width).toBeLessThanOrEqual(v.width)
  expect(b.y + b.height).toBeLessThanOrEqual(v.height)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect(await editor(page).evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true)
  test.skip(!!isMobile, 'на телефоне меню закрывает почти всю страницу')
  await page.getByRole('link', { name: 'Сделки', exact: true }).first().click()
  await expect(page).toHaveURL(/\/dashboard$/)
  await expect(page.locator('[data-theme-part="cards"]')).toHaveAttribute('aria-checked', 'true')
  await page.locator('.stroke-chart').first().click({ force: true })
  await expect(page.locator('[data-theme-part="chart"]')).toHaveAttribute('aria-checked', 'true')
})
