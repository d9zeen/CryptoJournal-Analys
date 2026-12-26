// Главная → «Как выглядит дневник изнутри» (features/landing/DiaryTabs.tsx + landing/diary): живой пример на демо-сделках вместо снимков (01.12.2026)
import type { Page } from '@playwright/test'
import { test, expect, fakeSupabase } from './fixtures'

const num = (s: string | null) => Number((s ?? '').replace(/[^\d,.−-]/g, '').replace('−', '-').replace(/\s/g, '').replace(',', '.'))

/** блок грузится лениво, когда к нему подходят (аудит 04.12.2026) */
async function openBlock(page: Page) {
  await page.goto('')
  await page.locator('#inside').scrollIntoViewIfNeeded()
  const block = page.locator('[data-diary]')
  await block.scrollIntoViewIfNeeded()
  return block
}

/** окно примера листается только вниз: масштаб 85 % не должен давать прокрутку вбок */
const noSideScroll = async (page: Page) =>
  expect(await page.locator('[data-diary-body]').evaluate((el) => el.scrollWidth - el.clientWidth), 'окно примера листается вбок').toBeLessThanOrEqual(0)

test('сделка — чеком, как в дневнике: чек, график, «Изменить» пересчитывает чек, «Отмена» и «Сохранить»; список: фильтр, сортировка, строка → сделка', async ({ page, db, isMobile }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await fakeSupabase(page, db, { signedIn: false })
  const block = await openBlock(page)
  const tabs = block.getByRole('tablist', { name: 'Экраны дневника' }).getByRole('tab')
  await expect(tabs).toHaveText(['Сделка', 'Список сделок', 'Разбор'])

  // сразу — записанная сделка: чек с отмеченной ошибкой и график, полей нет
  const trade = block.locator('[data-diary-screen="trade"]')
  const paper = trade.locator('[data-trade-paper]')
  await expect(paper).toHaveAttribute('data-receipts', 'print')
  await expect(paper).toContainText('Итого')
  await expect(paper.locator('.receipt-stamp')).toHaveCount(1)
  await expect(trade.locator('[data-diary-mistakes] [aria-pressed="true"]')).toHaveCount(1)
  await expect(trade.locator('[data-chart-source="demo"]')).toContainText('Цена в примере выдумана')
  await expect(trade.locator('[data-metric="mfe"]')).toBeVisible()
  await expect(trade.locator('[data-diary-fields]')).toHaveCount(0)
  await expect(block.locator('[data-diary-actions]')).toHaveCount(0)
  await trade.locator('[data-interval="1h"]').click()
  await expect(trade.locator('[data-chart-source="demo"]')).toContainText('1ч')

  // список: 60 сделок; «Short» оставляет только шорты; сортировка по PnL (на телефоне — карточки, без заголовков)
  await tabs.filter({ hasText: 'Список сделок' }).click()
  const list = block.locator('[data-diary-screen="list"]')
  await expect(list.locator('[data-diary-count]')).toHaveText('Сделок: 60')
  await expect(list.locator('[data-market-tabs] [role="tab"]')).toHaveText([/^Все\s*60$/, /^Фьючерсы\s*60$/])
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

  // строка → эта сделка чеком; «Изменить» → поля на месте графика, цена выхода → чек пересчитался сразу; «Отмена» — как было
  const row = list.locator('[data-diary-row]').first()
  const rowId = (await row.getAttribute('data-diary-row'))!
  await row.click()
  const total = paper.locator('[data-paper-total]')
  // на телефоне «Изменить» — под чеком, как в дневнике
  const edit = trade.getByRole('button', { name: 'Изменить' })
  const before = (await total.textContent())!
  expect(num(before)).not.toBe(0)
  await edit.click()
  await expect(trade.locator('[data-trade-chart]')).toHaveCount(0)
  const exit = trade.getByLabel('Цена выхода')
  const entryPrice = await trade.getByLabel('Цена входа').inputValue()
  await exit.fill(entryPrice)
  await expect(total).toHaveText('0,00 $')
  const bar = block.locator('[data-diary-actions]')
  await bar.getByRole('button', { name: 'Отмена' }).click()
  await expect(total).toHaveText(before)
  await expect(trade.locator('[data-trade-chart]')).toBeVisible()
  await expect(bar).toHaveCount(0)

  // «Сохранить»: полоса у нижнего края окна, после записи — строка «Сохранено» и снова график
  await edit.click()
  await exit.fill(entryPrice)
  const inWindow = await page.evaluate(() => {
    const box = (s: string) => document.querySelector(s)!.getBoundingClientRect()
    return { bar: box('[data-diary-actions]').bottom, top: box('[data-diary-actions]').top, win: box('[data-diary-body]').bottom }
  })
  expect(inWindow.bar).toBeLessThanOrEqual(inWindow.win + 1)
  expect(inWindow.win - inWindow.top).toBeLessThan(140)
  await noSideScroll(page)
  await bar.getByRole('button', { name: 'Сохранить' }).click()
  await expect(block.locator('[data-diary-saved]')).toContainText('Сохранено в примере')
  await expect(trade.locator('[data-trade-chart]')).toBeVisible()
  // в списке у сделки теперь 0, фильтр «Short» остался
  await tabs.filter({ hasText: 'Список сделок' }).click()
  await expect(list.locator(`[data-diary-row="${rowId}"]`)).toContainText('0,00 $')
  await expect(list.locator('[data-diary-count]')).toHaveText(`Сделок: ${shorts}`)

  // стрелки по вкладкам — по кругу
  await tabs.filter({ hasText: 'Разбор' }).click()
  await tabs.filter({ hasText: 'Разбор' }).focus()
  await page.keyboard.press('ArrowRight')
  await expect(tabs.first()).toBeFocused()
  await expect(tabs.first()).toHaveAttribute('aria-selected', 'true')

  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width)
  expect(errors).toEqual([])
})

test('новая сделка — форма: ошибки полей, запись попадает в список; «Поделиться» открывает чек', async ({ page, db }) => {
  await fakeSupabase(page, db, { signedIn: false })
  const block = await openBlock(page)
  const trade = block.locator('[data-diary-screen="trade"]')
  await trade.locator('[data-share-trade]').click()
  await expect(page.locator('dialog[open]')).toContainText('Скачать')
  await page.keyboard.press('Escape')
  await expect(page.locator('dialog[open]')).toHaveCount(0)

  await block.getByRole('tab', { name: 'Список сделок' }).click()
  await block.locator('[data-diary-screen="list"]').getByRole('button', { name: '+ Сделка' }).click()
  await expect(trade.locator('[data-trade-paper]')).toHaveCount(0)
  const bar = block.locator('[data-diary-actions]')
  await bar.getByRole('button', { name: 'Сохранить' }).click()
  await expect(trade.getByLabel('Пара')).toHaveAttribute('aria-invalid', 'true')
  await trade.getByLabel('Пара').fill('BTCUSDT')
  await trade.getByLabel('Цена входа').fill('100')
  await trade.getByLabel('Цена выхода').fill('110')
  await trade.getByLabel('Размер позиции, $').fill('1000')
  await expect(trade.locator('[data-diary-stat="pnl"]')).toContainText('+100,00 $')
  await bar.getByRole('button', { name: 'Сохранить' }).click()
  // записали — это уже обычная сделка: чек
  await expect(trade.locator('[data-paper-total]')).toHaveText('+100,00 $')
  await expect(block.locator('[data-diary-saved]')).toBeVisible()
  await block.getByRole('tab', { name: 'Список сделок' }).click()
  await expect(block.locator('[data-diary-count]')).toHaveText('Сделок: 61')
})

test('«Разбор» — как в дневнике: период в заголовке, лента; строка оставляет в ленте свои сделки, карточка открывает сделку', async ({ page, db, isMobile }) => {
  await fakeSupabase(page, db, { signedIn: false })
  const block = await openBlock(page)
  await block.getByRole('tab', { name: 'Разбор', exact: true }).click()
  const analysis = block.locator('[data-diary-screen="analysis"]')
  await expect(analysis.getByRole('heading', { level: 3 }).first()).toContainText('Разбор сделок')
  await expect(page.locator('h1')).toHaveCount(1)
  await expect(analysis.getByRole('tab')).toHaveCount(5)
  await analysis.getByRole('tab', { name: /Long \/ Short/ }).click()
  const rows = analysis.locator('[data-shot="analysis-table"] tbody tr')
  await expect(rows).toHaveCount(2)
  await rows.filter({ hasText: 'Long' }).click()
  const strip = analysis.locator('[data-shot="group-trades"]')
  await expect(strip).toContainText(/Long · сделок: \d+/)
  await expect(strip.locator('[data-trade-card]').filter({ hasText: 'Short' })).toHaveCount(0)
  await strip.getByRole('button', { name: 'Показать все сделки' }).click()
  await expect(strip).toContainText('Все сделки периода')

  // период — словами в заголовке
  await analysis.locator('[data-period]').click()
  await page.getByRole('menuitemradio', { name: 'Неделя' }).click()
  await expect(analysis.locator('[data-period]')).toContainText('за неделю')

  // день без сделок: содержимое короткое, но календарь открывается целиком (на телефоне он — панель снизу экрана)
  if (!isMobile) {
    await analysis.locator('[data-period]').click()
    await page.getByRole('menuitemradio', { name: 'Свой диапазон' }).click()
    await analysis.getByRole('button', { name: 'Сегодня', exact: true }).click()
    await analysis.getByRole('button', { name: 'Применить' }).click()
    await expect(strip).toHaveCount(0)
    await analysis.locator('[data-period]').click()
    await page.getByRole('menuitemradio', { name: 'Свой диапазон' }).click()
    const cut = await analysis.getByRole('button', { name: 'Применить' }).evaluate((el) => el.getBoundingClientRect().bottom - el.closest('[data-diary-scale]')!.getBoundingClientRect().bottom)
    expect(cut, 'календарь обрезан окном примера').toBeLessThanOrEqual(0)
    await page.keyboard.press('Escape')
    await analysis.locator('[data-period]').click()
    await page.getByRole('menuitemradio', { name: 'Всё время' }).click()
  }

  // карточка ленты → чек этой сделки
  const card = strip.locator('[data-trade-card]').first()
  const pnl = (await card.locator('.num').first().textContent())!
  await noSideScroll(page)
  await card.click()
  await expect(block.locator('[data-paper-total]')).toHaveText(pnl)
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
  const block = await openBlock(page)
  await expect(block.getByRole('tab').first()).toHaveText('Trade')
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
  const block = await openBlock(page)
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
