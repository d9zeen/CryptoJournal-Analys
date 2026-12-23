/**
 * Наборы фильтров списка сделок (0049, владелец 23.12.2026): сохранить под своим названием, включить одной кнопкой, переименовать, удалить.
 */
import type { Page } from '@playwright/test'
import { expect, fakeSupabase, makeTrade, test } from './fixtures'

const button = (page: Page) => page.locator('[data-filter-sets]')
const panel = (page: Page) => page.getByRole('dialog', { name: 'Наборы фильтров' })

test('сохранить фильтры и сортировку, сбросить, включить одной кнопкой', async ({ page, db, isMobile }) => {
  db.trades = [0, 1, 2, 3, 4, 5].map((i) => makeTrade(i))
  await fakeSupabase(page, db)
  await page.goto('trades')
  await expect(page.getByText('Сделок: 6')).toBeVisible()
  await button(page).click()
  // ничего не включено — сохранять нечего
  await expect(panel(page)).toContainText('Включите фильтры или сортировку')
  await expect(panel(page).getByRole('textbox')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(panel(page)).toHaveCount(0)
  await expect(button(page)).toBeFocused()

  await page.getByRole('button', { name: 'Short', exact: true }).click()
  await page.getByRole('button', { name: 'Минус', exact: true }).click()
  if (isMobile) await page.getByRole('combobox', { name: 'Сортировка' }).selectOption('pnl:asc')
  else {
    await page.getByRole('button', { name: 'Сортировать: PnL' }).click()
    await page.getByRole('button', { name: 'Сортировать: PnL' }).click()
  }
  await expect(page.getByText('Сделок: 1')).toBeVisible()
  await button(page).click()
  await panel(page).getByRole('textbox').fill('  Шорты в минус ')
  await panel(page).getByRole('button', { name: 'Сохранить' }).click()
  await expect(button(page)).toHaveText('Шорты в минус')
  await expect(panel(page).getByRole('button', { name: 'Шорты в минус', exact: true })).toHaveAttribute('aria-pressed', 'true')
  expect(db.filterSets).toEqual([{ id: 'fs-1', name: 'Шорты в минус', query: 'side=short&result=loss&sort=pnl&dir=asc' }])

  // сбросили и открыли в другой раз — набор на месте, одно нажатие возвращает вид
  await page.goto('trades')
  await expect(page.getByText('Сделок: 6')).toBeVisible()
  await expect(button(page)).toHaveText('Наборы')
  await button(page).click()
  await panel(page).getByRole('button', { name: 'Шорты в минус', exact: true }).click()
  await expect(panel(page)).toHaveCount(0)
  await expect(page).toHaveURL(/side=short&result=loss&sort=pnl&dir=asc/)
  await expect(page.getByText('Сделок: 1')).toBeVisible()
  // поменяли фильтр — это уже не тот набор
  await page.getByRole('button', { name: 'Минус', exact: true }).click()
  await expect(button(page)).toHaveText('Наборы')
  await page.getByRole('button', { name: 'Сбросить' }).click()
  await expect(page.getByText('Сделок: 6')).toBeVisible()
})

test('переименовать, заменить под тем же названием и удалить', async ({ page, db }) => {
  db.trades = [0, 1, 2].map((i) => makeTrade(i))
  db.filterSets = [
    { id: 'a', name: 'Лонги', query: 'side=long' },
    { id: 'b', name: 'Биткоин', query: 'q=BTC' },
  ]
  await fakeSupabase(page, db)
  await page.goto('trades?q=btc')
  // ?q=btc и сохранённое BTC — один и тот же вид
  await expect(button(page)).toHaveText('Биткоин')
  await button(page).click()
  await panel(page).getByRole('button', { name: 'Переименовать «Лонги»' }).click()
  const field = panel(page).getByRole('textbox', { name: 'Название набора' })
  await field.fill('Биткоин')
  await field.press('Enter')
  await expect(panel(page).getByRole('alert')).toBeVisible() // такое название уже есть
  await field.fill('Только лонги')
  await field.press('Enter')
  await expect(panel(page).getByRole('button', { name: 'Только лонги', exact: true })).toBeVisible()
  expect(db.filterSets!.map((x) => x.name)).toEqual(['Только лонги', 'Биткоин'])
  // Esc в поле отменяет правку, а не закрывает окошко
  await panel(page).getByRole('button', { name: 'Переименовать «Биткоин»' }).click()
  await field.press('Escape')
  await expect(panel(page).getByRole('button', { name: 'Биткоин', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: 'Плюс', exact: true }).click()
  await button(page).click()
  await panel(page).getByRole('textbox').fill('Биткоин')
  await panel(page).getByRole('button', { name: 'Заменить' }).click()
  await expect(button(page)).toHaveText('Биткоин')
  expect(db.filterSets![1].query).toBe('result=win&q=btc')

  await panel(page).getByRole('button', { name: 'Удалить «Биткоин»' }).click()
  await page.getByRole('dialog', { name: 'Удалить набор «Биткоин»?' }).getByRole('button', { name: 'Удалить' }).click()
  await expect(button(page)).toHaveText('Наборы')
  await expect(panel(page)).toBeVisible() // окно подтверждения не закрыло наборы
  expect(db.filterSets!.map((x) => x.name)).toEqual(['Только лонги'])
})

test('в наборе удалённый с тех пор сетап — включаем остальное, а не пустой список; фильтр из «Фильтров» раскрывает их', async ({ page, db }) => {
  db.trades = [0, 1, 2, 3].map((i) => makeTrade(i))
  db.filterSets = [{ id: 'a', name: 'Старый', query: 'side=long&setup=gone&status=closed' }]
  await fakeSupabase(page, db)
  await page.goto('trades')
  await expect(page.getByText('Сделок: 4')).toBeVisible()
  await button(page).click()
  await panel(page).getByRole('button', { name: 'Старый', exact: true }).click()
  await expect(page.getByText('Сделок: 2')).toBeVisible()
  await expect(page).not.toHaveURL(/setup=/)
  await expect(page.getByRole('combobox', { name: 'Статус' })).toHaveValue('closed')
})

test('таблицы в базе ещё нет — кнопки «Наборы» нет, список работает; не загрузилось — «Повторить»', async ({ page, db }) => {
  db.trades = [makeTrade(0)]
  db.filterSets = null
  await fakeSupabase(page, db)
  await page.goto('trades')
  await expect(page.getByText('Сделок: 1')).toBeVisible()
  await expect(button(page)).toHaveCount(0)

  db.filterSets = [{ id: 'a', name: 'Лонги', query: 'side=long' }]
  let down = true
  await page.route('**/rest/v1/filter_sets*', (r) => (down ? r.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"down"}' }) : r.fallback()))
  await page.reload()
  await button(page).click()
  await expect(panel(page).getByRole('alert')).toBeVisible({ timeout: 10_000 })
  down = false
  await panel(page).getByRole('button', { name: 'Повторить' }).click()
  await expect(panel(page).getByRole('button', { name: 'Лонги', exact: true })).toBeVisible()
})

test('окошко целиком на экране при любой ширине', async ({ page, db, isMobile }) => {
  test.skip(isMobile, 'ширины проверяем на компьютере')
  db.trades = [makeTrade(0)]
  db.filterSets = [{ id: 'a', name: 'Очень длинное название набора фильтров!!', query: 'side=long' }]
  await fakeSupabase(page, db)
  await page.goto('trades?side=long')
  for (const width of [360, 390, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 800 })
    await button(page).click()
    const box = (await panel(page).boundingBox())!
    expect(box.x, `${width}: слева`).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width, `${width}: справа`).toBeLessThanOrEqual(width)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${width}: прокрутка вбок`).toBe(0)
    await button(page).click()
  }
})
