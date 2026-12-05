// Главная → «Как выглядит дневник изнутри» (features/landing/DiaryTabs.tsx + landing/diary): живой пример на демо-сделках вместо снимков (01.12.2026)
import { test, expect, fakeSupabase } from './fixtures'

const num = (s: string | null) => Number((s ?? '').replace(/[^\d,.−-]/g, '').replace('−', '-').replace(/\s/g, '').replace(',', '.'))

test('вкладки и стрелки; список: фильтр и сортировка; строка → сделка; правка цены пересчитывает PnL; «Сохранить» меняет список', async ({ page, db, isMobile }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await fakeSupabase(page, db, { signedIn: false })
  await page.goto('')
  // блок грузится лениво, когда к нему подходят (аудит 04.12.2026)
  await page.locator('#inside').scrollIntoViewIfNeeded()
  const block = page.locator('[data-diary]')
  await block.scrollIntoViewIfNeeded()
  const tabs = block.getByRole('tab').filter({ hasText: /Запись сделки|Список сделок|^Разбор$|График сделки/ })
  await expect(block.getByRole('tablist', { name: 'Экраны дневника' }).getByRole('tab')).toHaveText(['Запись сделки', 'Список сделок', 'Разбор', 'График сделки'])
  // сразу — форма сделки: считает PnL и R, ошибка отмечена
  await expect(block.locator('[data-diary-screen="trade"]')).toBeVisible()
  await expect(block.locator('[data-diary-mistakes] [aria-pressed="true"]')).toHaveCount(1)

  // список: 60 сделок; «Short» оставляет только шорты; сортировка по PnL (на телефоне — карточки, без заголовков)
  await tabs.filter({ hasText: 'Список сделок' }).click()
  const list = block.locator('[data-diary-screen="list"]')
  await expect(list.locator('[data-diary-count]')).toHaveText('Сделок: 60')
  await list.getByRole('button', { name: 'Short', exact: true }).click()
  const shorts = Number((await list.locator('[data-diary-count]').textContent())!.replace(/\D/g, ''))
  expect(shorts).toBeGreaterThan(5)
  expect(shorts).toBeLessThan(60)
  await expect(list.locator('[data-diary-row]')).toHaveCount(shorts)
  if (!isMobile) {
    await list.getByRole('button', { name: 'Сортировать: PnL' }).click()
    const pnls = await list.locator('[data-pnl]').allTextContents()
    expect(num(pnls[0])).toBeGreaterThanOrEqual(num(pnls[pnls.length - 1]))
  }

  // строка → эта сделка в форме; цена выхода → PnL пересчитался сразу
  const row = list.locator('[data-diary-row]').first()
  const rowId = (await row.getAttribute('data-diary-row'))!
  await row.click()
  const form = block.locator('[data-diary-screen="trade"]')
  await expect(form).toBeVisible()
  const pnl = form.locator('[data-diary-stat="pnl"]')
  const before = num(await pnl.textContent())
  const entry = form.getByLabel('Цена входа')
  await form.getByLabel('Цена выхода').fill(await entry.inputValue())
  await expect(pnl).toHaveText('0,00 $')
  expect(before).not.toBe(0)
  await form.getByRole('button', { name: 'Сохранить' }).click()
  await expect(form.locator('[data-diary-saved]')).toContainText('Сохранено в примере')
  // в списке у сделки теперь 0
  await tabs.filter({ hasText: 'Список сделок' }).click()
  await expect(list.locator(`[data-diary-row="${rowId}"]`)).toContainText('0,00 $')

  // стрелки по вкладкам — по кругу
  await tabs.filter({ hasText: 'График сделки' }).click()
  await tabs.filter({ hasText: 'График сделки' }).focus()
  await page.keyboard.press('ArrowRight')
  await expect(tabs.filter({ hasText: 'Запись сделки' })).toBeFocused()
  await expect(tabs.filter({ hasText: 'Запись сделки' })).toHaveAttribute('aria-selected', 'true')

  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width)
  expect(errors).toEqual([])
})

test('«Разбор»: вкладки с Long / Short, строка → список с фильтром; график: таймфрейм и листание сделок', async ({ page, db }) => {
  await fakeSupabase(page, db, { signedIn: false })
  await page.goto('')
  // блок грузится лениво, когда к нему подходят (аудит 04.12.2026)
  await page.locator('#inside').scrollIntoViewIfNeeded()
  const block = page.locator('[data-diary]')
  await block.scrollIntoViewIfNeeded()
  await block.getByRole('tab', { name: 'Разбор', exact: true }).click()
  const analysis = block.locator('[data-diary-screen="analysis"]')
  await expect(analysis.getByRole('tab')).toHaveCount(5)
  await analysis.getByRole('tab', { name: /Long \/ Short/ }).click()
  const table = analysis.locator('[data-shot="analysis-table"]')
  await expect(table.locator('tbody tr')).toHaveCount(2)
  const longs = Number((await table.locator('tbody tr', { hasText: 'Long' }).locator('td').nth(1).textContent())!.replace(/\D/g, '')) || null
  await table.locator('tbody tr', { hasText: 'Long' }).click()
  const list = block.locator('[data-diary-screen="list"]')
  await expect(list.locator('[data-diary-filtered]')).toContainText('Из «Разбора»: Long')
  if (longs) await expect(list.locator('[data-diary-count]')).toHaveText(`Сделок: ${longs}`)
  await list.getByRole('button', { name: 'Показать все' }).click()
  await expect(list.locator('[data-diary-count]')).toHaveText('Сделок: 60')

  // график сделки: выдуманная цена подписана, MFE / MAE есть, таймфрейм переключается, стрелки листают сделки
  await block.getByRole('tab', { name: 'График сделки' }).click()
  const chart = block.locator('[data-diary-screen="chart"]')
  await expect(chart.locator('[data-chart-source="demo"]')).toContainText('Цена в примере выдумана')
  await expect(chart.locator('[data-metric="mfe"]')).toBeVisible()
  await chart.locator('[data-interval="1h"]').click()
  await expect(chart.locator('[data-chart-source="demo"]')).toContainText('1ч')
  const pos = chart.locator('[data-diary-position]')
  const was = await pos.textContent()
  await chart.locator('[data-diary-step="1"]').click()
  await expect(pos).not.toHaveText(was!)
})

test('английский и тёмная тема: тексты примера на английском', async ({ page, db }) => {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('cj-theme-v2', 'dark')
      localStorage.setItem('cj-lang', 'en')
    } catch {
      /* нет хранилища */
    }
  })
  await fakeSupabase(page, db, { signedIn: false })
  await page.goto('')
  // блок грузится лениво, когда к нему подходят (аудит 04.12.2026)
  await page.locator('#inside').scrollIntoViewIfNeeded()
  const block = page.locator('[data-diary]')
  await block.scrollIntoViewIfNeeded()
  await expect(block.getByRole('tab').first()).toHaveText('Logging a trade')
  await expect(block.locator('[data-diary-mistakes]')).toContainText('No stop')
  await block.getByRole('tab', { name: 'Trade list' }).click()
  await expect(block.locator('[data-diary-count]')).toContainText('60')
})

test('окно примера — по экрану: от заголовка блока до низа окна помещается под шапкой на 1280×720, 1440×900, 1920×1080; на компьютере экраны — 85 %', async ({ page, db, isMobile }) => {
  test.skip(isMobile, 'на телефоне окно фиксированной высоты, масштаб 100 %')
  await fakeSupabase(page, db, { signedIn: false })
  for (const [w, h] of [[1280, 720], [1440, 900], [1920, 1080]] as const) {
    await page.setViewportSize({ width: w, height: h })
    await page.goto('')
    await page.locator('#inside').scrollIntoViewIfNeeded()
    await page.locator('[data-diary-panel]').waitFor()
    const fit = await page.evaluate(() => {
      const h2 = document.querySelector('#inside h2')!.getBoundingClientRect()
      const panel = document.querySelector('[data-diary-panel]')!.getBoundingClientRect()
      return panel.bottom - h2.top
    })
    // 80px — шапка сайта (scroll-mt-20 у блока)
    expect(fit, `${w}×${h}`).toBeLessThanOrEqual(h - 80)
    await expect(page.locator('[data-diary-scale="0.85"]')).toHaveCount(1)
  }
})

test('список примера: быстрый набор в поиске не теряет буквы', async ({ page, db }) => {
  await fakeSupabase(page, db, { signedIn: false })
  await page.goto('')
  // блок грузится лениво, когда к нему подходят (аудит 04.12.2026)
  await page.locator('#inside').scrollIntoViewIfNeeded()
  const block = page.locator('[data-diary]')
  await block.scrollIntoViewIfNeeded()
  await block.getByRole('tab').filter({ hasText: 'Список сделок' }).click()
  const list = block.locator('[data-diary-screen="list"]')
  const box = list.getByRole('searchbox', { name: 'Поиск по паре' })
  await box.click()
  await page.keyboard.type('superlongmeme', { delay: 20 })
  await expect(box).toHaveValue('superlongmeme')
  await expect(list.locator('[data-diary-row]')).toHaveCount(0)
  await box.fill('')
  await page.keyboard.type('btc', { delay: 20 })
  await expect(box).toHaveValue('btc')
  await expect(list.locator('[data-diary-count]')).not.toHaveText('Сделок: 60')
})
