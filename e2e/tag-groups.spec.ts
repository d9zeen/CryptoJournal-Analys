/**
 * Свои группы тегов (0041, владелец 22.12.2026): «Настройки → Оформление → Теги» — завести группу и теги,
 * отметить сделку в форме, увидеть группу вкладкой «Разбора»; без таблиц в базе — всё как раньше.
 */
import { test, expect, fakeSupabase, makeTrade } from './fixtures'

test('завести группу и теги, отметить сделку, увидеть в «Разборе»', async ({ page, db }) => {
  db.trades = Array.from({ length: 6 }, (_, i) => makeTrade(i))
  await fakeSupabase(page, db)
  await page.goto('settings#look')
  const box = page.locator('[data-lists]')
  await expect(box.getByText(/«Таймфрейм» с тегами 1ч и 4ч/)).toBeVisible()
  await box.getByRole('button', { name: 'Своя группа' }).click()
  await box.getByLabel('Название новой группы').fill('Таймфрейм')
  await box.getByLabel('Название новой группы').press('Enter')
  const row = box.locator('[data-tag-chips^="group:"]')
  await expect(row).toHaveCount(1)
  // теги — как у сетапов: «Добавить», Enter — сразу следующий
  // база отвечает не сразу: ответ на первый тег не должен стереть уже набранный второй (22.12.2026 — второй терялся)
  await page.route('**/rest/v1/group_tags*', async (route) => {
    if (route.request().method() === 'POST') await new Promise((r) => setTimeout(r, 500))
    await route.fallback()
  })
  await row.getByRole('button', { name: 'Добавить: Таймфрейм' }).click()
  const input = row.getByLabel('Новое название: Таймфрейм')
  await input.fill('1ч')
  await input.press('Enter')
  await input.fill('4ч')
  await input.press('Enter')
  await expect(row.locator('[data-tag]').filter({ hasText: /^(1ч|4ч)$/ })).toHaveCount(2)
  expect(db.groupTags?.map((x) => x.name)).toEqual(['1ч', '4ч'])
  // название группы — переименовать
  await box.getByRole('button', { name: 'Группа «Таймфрейм», изменить' }).click()
  await box.getByLabel('Название группы').fill('ТФ')
  await box.getByLabel('Название группы').press('Enter')
  await expect(box.getByRole('button', { name: 'Группа «ТФ», изменить' })).toBeVisible()
  expect(db.tagGroups?.[0].name).toBe('ТФ')

  // форма сделки: строка группы, отметить «4ч», сохранить
  await page.goto(`trades/${db.trades[1].id}`)
  const picker = page.locator('[data-group-pickers]').getByRole('group', { name: 'ТФ' })
  await picker.getByRole('button', { name: '4ч' }).click()
  await expect(picker.getByRole('button', { name: '4ч' })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Сохранить сделку' }).first().click()
  await expect(page).toHaveURL(/\/trades$/)
  const fourH = db.groupTags!.find((x) => x.name === '4ч')!.id
  expect(db.trades[1].trade_group_tags).toEqual([{ tag_id: fourH }])

  // «Разбор»: вкладка группы после встроенных, строки «4ч» и «Не отмечено»
  await page.goto('analysis')
  const tab = page.getByRole('tab', { name: /ТФ/ })
  await expect(tab).toBeVisible()
  await tab.click()
  await expect(page).toHaveURL(/tab=g%3A|tab=g:/)
  const table = page.getByRole('tabpanel')
  await expect(table.locator('[data-row]').filter({ hasText: '4ч' })).toHaveCount(1)
  await expect(table.locator('[data-row]').filter({ hasText: 'Не отмечено' })).toHaveCount(1)

  // удалить группу — с подтверждением; со сделок снимается
  await page.goto('settings#look')
  await box.getByRole('button', { name: 'Группа «ТФ», изменить' }).click()
  await box.getByRole('button', { name: 'Удалить группу' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Удалить группу' }).click()
  await expect(row).toHaveCount(0)
  expect(db.trades[1].trade_group_tags).toEqual([])
})

test('таблиц своих групп нет (миграция не применена) — сделки, форма и «Разбор» работают как раньше', async ({ page, db }) => {
  db.tagGroups = null
  db.trades = [makeTrade(0), makeTrade(1)]
  await fakeSupabase(page, db)
  await page.goto('settings#look')
  await expect(page.locator('[data-tag-chips="setups"]')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Своя группа' })).toHaveCount(0)
  await page.goto(`trades/${db.trades[0].id}`)
  await expect(page.getByRole('button', { name: 'Сохранить сделку' }).first()).toBeVisible()
  await expect(page.locator('[data-group-pickers]')).toHaveCount(0)
  await page.goto('analysis')
  await expect(page.locator('[data-analysis-tab]')).toHaveCount(5)
  // «Статистика» спрашивает сделки сразу несколькими запросами — все должны перейти на запрос без групп, а не только первый
  await page.goto('dashboard')
  await expect(page.locator('[data-shot="kpi"]')).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
})
