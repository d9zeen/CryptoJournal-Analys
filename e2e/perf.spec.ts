/**
 * Много сделок: всё учитывается (Supabase отдаёт не больше 1000 строк за запрос — догружаем пачками),
 * а страница не раздувается (список рисуется по 100, графики прорежены).
 */
import { test, expect, fakeSupabase, makeTrade } from './fixtures'

const many = (n: number) =>
  Array.from({ length: n }, (_, i) =>
    makeTrade(i, {
      entry_at: new Date(Date.UTC(2024, 0, 1) + i * 3_600_000 * 7).toISOString(),
      exit_at: new Date(Date.UTC(2024, 0, 1) + i * 3_600_000 * 7 + 3_600_000).toISOString(),
    }),
  )

test('5000 сделок: дашборд считает все, график укрупнён, страница лёгкая', async ({ page, db }) => {
  db.trades = many(5000)
  await fakeSupabase(page, db)
  await page.goto('dashboard')
  await expect(page.getByText('сделок: 5000').first()).toBeVisible()
  await expect(page.getByText(/PnL по (неделям|месяцам)/)).toBeVisible()
  await page.waitForLoadState('networkidle')
  expect(await page.evaluate(() => document.querySelectorAll('*').length)).toBeLessThan(3000)
})

test('5000 сделок: список показывает все по 100 и догружает', async ({ page, db }) => {
  db.trades = many(5000)
  await fakeSupabase(page, db)
  await page.goto('trades')
  await expect(page.getByText('Сделок: 5000')).toBeVisible()
  expect(await page.evaluate(() => document.querySelectorAll('*').length)).toBeLessThan(3000)
  await page.getByRole('button', { name: 'Показать ещё 100 (осталось 4900)' }).click()
  await expect(page.getByRole('button', { name: 'Показать ещё 100 (осталось 4800)' })).toBeVisible()
})

test('5000 сделок: сортировка по PnL и быстрый фильтр — без подвисаний, по 100 на экране', async ({ page, db, isMobile }) => {
  test.skip(isMobile, 'сортировка заголовком — на компьютере')
  db.trades = many(5000)
  await fakeSupabase(page, db)
  await page.goto('trades')
  await expect(page.getByText('Сделок: 5000')).toBeVisible()
  // время от клика до перерисовки (сортировка и фильтр — по уже загруженным сделкам, без запросов к базе)
  const timed = async (act: () => Promise<void>, until: () => Promise<void>) => {
    const t0 = Date.now()
    await act()
    await until()
    return Date.now() - t0
  }
  const sortMs = await timed(
    () => page.getByRole('button', { name: 'Сортировать: PnL' }).click(),
    () => expect(page.locator('th[aria-sort="descending"]')).toContainText('PnL'),
  )
  const filterMs = await timed(
    () => page.getByRole('button', { name: 'Long', exact: true }).click(),
    () => expect(page.getByText('Сделок: 2500')).toBeVisible(),
  )
  expect(sortMs, 'сортировка 5000 сделок').toBeLessThan(1500)
  expect(filterMs, 'фильтр 5000 сделок').toBeLessThan(1500)
  // на экране по-прежнему порция из 100 строк
  await expect(page.locator('tbody tr')).toHaveCount(100)
  expect(await page.evaluate(() => document.querySelectorAll('*').length)).toBeLessThan(3500)
})

test('5000 сделок: «Разбор» открывается быстро, лента рисуется порциями и догружается при прокрутке', async ({ page, db }) => {
  db.listNames = ['Пробой уровня', 'Отбой']
  db.trades = many(5000).map((t, i) => ({ ...t, setup_id: i % 2 ? 's1' : 's2' }))
  await fakeSupabase(page, db)
  const t0 = Date.now()
  await page.goto('analysis')
  const strip = page.locator('[data-strip]')
  await expect(strip).toHaveAttribute('data-shown', '24')
  expect(Date.now() - t0, 'открытие «Разбора»').toBeLessThan(8000)
  expect(await page.evaluate(() => document.querySelectorAll('*').length)).toBeLessThan(4000)
  // клик по строке и смена вкладки — без подвисаний
  const t1 = Date.now()
  await page.locator('[data-shot="analysis-table"] tbody tr').first().click()
  await expect(page.locator('[data-shot="group-trades"] h2')).toContainText('2500')
  await page.getByRole('tab', { name: /Пары/ }).click()
  await expect(page).toHaveURL(/tab=pairs/)
  await expect(strip).toHaveAttribute('data-shown', '24')
  expect(Date.now() - t1, 'клик по строке и смена вкладки').toBeLessThan(3000)
  // прокрутили ленту до конца — дорисовалась следующая порция
  await strip.evaluate((el) => el.scrollTo({ left: el.scrollWidth }))
  await expect(strip).toHaveAttribute('data-shown', '48')
})

test('«Статистика» на 1500 сделках: смена периода не создаёт форматтеры дат заново на каждую сделку (аудит 04.12.2026)', async ({ page, db, isMobile }) => {
  test.skip(isMobile, 'одного проекта достаточно')
  // считаем new Intl.DateTimeFormat: он дорогой, раньше создавался на каждую дату графика, строку таблицы и пояс браузера
  await page.addInitScript(() => {
    const Orig = Intl.DateTimeFormat
    const w = window as unknown as { __dtf: number }
    w.__dtf = 0
    const Counted = function (this: unknown, ...a: ConstructorParameters<typeof Intl.DateTimeFormat>) {
      w.__dtf++
      return new Orig(...a)
    } as unknown as typeof Intl.DateTimeFormat
    Object.assign(Counted, Orig)
    Counted.prototype = Orig.prototype
    Intl.DateTimeFormat = Counted
  })
  const now = Date.now()
  db.trades = Array.from({ length: 1500 }, (_, i) =>
    makeTrade(i, { entry_at: new Date(now - (1500 - i) * 3_600_000 * 5).toISOString(), exit_at: new Date(now - (1500 - i) * 3_600_000 * 5 + 3_600_000).toISOString() }),
  )
  await fakeSupabase(page, db)
  await page.goto('dashboard')
  await expect(page.getByText('сделок: 1500').first()).toBeVisible()
  const radios = page.getByRole('radiogroup', { name: 'Период', exact: true }).getByRole('radio')
  const count = () => page.evaluate(() => (window as unknown as { __dtf: number }).__dtf)
  // первый проход прогревает кэш; дальше смена периода — почти без новых форматтеров
  for (const k of [0, 1, 2]) await radios.nth(k).click()
  await page.waitForTimeout(300)
  const before = await count()
  for (const k of [0, 1, 2]) {
    await radios.nth(k).click()
    await page.waitForTimeout(200)
  }
  expect((await count()) - before).toBeLessThan(30)
})
