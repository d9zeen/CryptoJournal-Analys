/**
 * «Вернуть удалённое» (23.12.2026): 10 секунд сделка только спрятана, из базы удаляется потом.
 * Часы страницы — page.clock: ждать по-настоящему не надо, fastForward проматывает 10 секунд.
 */
import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, fakeSupabase, makeTrade, test, type FakeDb } from './fixtures'

const id = (i: number) => `00000000-0000-0000-0000-${String(i).padStart(12, '0')}`
const strip = (page: Page) => page.locator('[data-undo-row]')
const deletes = (db: FakeDb) => (db.tradeWrites ?? []).filter((w) => w.method === 'DELETE').map((w) => w.ids)

async function deleteFromPage(page: Page, i: number) {
  await page.goto(`trades/${id(i)}`)
  await page.getByRole('button', { name: 'Удалить', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Удалить сделку?' })
  await expect(dialog).toContainText('Вернуть можно в течение 10 секунд')
  await dialog.getByRole('button', { name: 'Удалить' }).click()
  await expect(page).toHaveURL(/\/trades$/)
}

async function deleteFromList(page: Page, names: RegExp[]) {
  for (const n of names) await page.getByRole('checkbox', { name: n }).check()
  await page.getByRole('region', { name: `Выбрано: ${names.length}` }).getByRole('button', { name: 'Удалить' }).click()
  await page.getByRole('dialog', { name: 'Удалить сделки?' }).getByRole('button', { name: `Удалить ${names.length}` }).click()
}

test('со страницы сделки: спрятана везде, «Вернуть» — вся на месте, в базе ничего не происходило', async ({ page, db }) => {
  db.tagGroups = [{ id: 'g1', name: 'Таймфрейм' }]
  db.groupTags = [{ id: 'gt1', group_id: 'g1', name: '4ч' }]
  db.listNames = ['Пробой', 'Азарт', 'FOMO']
  const shot = { id: 'shot1', trade_id: id(1), path: 'u/1/a.webp', sort_order: 0, created_at: '2026-09-02T10:00:00Z' }
  db.trades = [0, 1, 2].map((i) => makeTrade(i))
  Object.assign(db.trades[1], { note: 'Вошёл по плану', trade_mistakes: [{ tag_id: 's3' }], trade_group_tags: [{ tag_id: 'gt1' }], trade_screenshots: [shot] })
  await page.clock.install()
  await fakeSupabase(page, db)
  await deleteFromPage(page, 1)
  await expect(strip(page)).toContainText('Удалено: ETH/USDT')
  await expect(page.getByText('Сделок: 2')).toBeVisible()
  // и на других страницах её нет, а полоска — есть
  await page.getByRole('link', { name: 'Разбор' }).click()
  await expect(page.locator('[data-analysis-controls]')).toBeVisible()
  await expect(strip(page)).toBeVisible()
  await expect(page.locator('main').getByText('ETH')).toHaveCount(0)

  await strip(page).getByRole('button', { name: 'Вернуть' }).click()
  await expect(strip(page)).toHaveCount(0)
  await expect(page.locator('main').getByText('ETH').first()).toBeVisible()
  await page.clock.fastForward(15_000)
  expect(db.tradeWrites ?? []).toEqual([])
  await page.goto(`trades/${id(1)}`)
  await expect(page.getByLabel('Заметка')).toHaveValue('Вошёл по плану')
  await expect(page.getByRole('button', { name: 'FOMO' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('[data-group-pickers]').getByRole('button', { name: '4ч' })).toHaveAttribute('aria-pressed', 'true')
  expect(db.trades[1].trade_screenshots).toEqual([shot])
})

test('прошло 10 секунд — удалена из базы вместе с файлами скриншотов и больше не появляется', async ({ page, db }) => {
  const removed: unknown[] = []
  db.trades = [0, 1, 2].map((i) => makeTrade(i))
  db.trades[1].trade_screenshots = [{ id: 'shot1', trade_id: id(1), path: 'u/1/a.webp', sort_order: 0, created_at: '2026-09-02T10:00:00Z' }]
  await page.clock.install()
  await fakeSupabase(page, db)
  await page.route('**/storage/v1/object/screenshots', (r) => {
    removed.push(r.request().postDataJSON())
    return r.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
  })
  await deleteFromPage(page, 1)
  await expect(strip(page)).toBeVisible()
  await page.clock.fastForward(5_000)
  await expect(strip(page)).toBeVisible()
  expect(deletes(db)).toEqual([])
  await page.clock.fastForward(5_500)
  await expect(strip(page)).toHaveCount(0)
  await expect.poll(() => deletes(db)).toEqual([[id(1)]])
  await expect.poll(() => removed).toEqual([{ prefixes: ['u/1/a.webp'] }])
  await expect(page.getByText('Сделок: 2')).toBeVisible()
  await page.goto(`trades/${id(1)}`)
  await expect(page.getByText('Сделка не найдена')).toBeVisible()
})

test('пачкой и ещё одну следом: две строки, у каждой свои 10 секунд', async ({ page, db }) => {
  db.trades = [0, 1, 2, 3].map((i) => makeTrade(i, { symbol: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT'][i] }))
  await page.clock.install()
  await fakeSupabase(page, db)
  await page.goto('trades')
  await deleteFromList(page, [/ETHUSDT/, /SOLUSDT/])
  await expect(strip(page)).toContainText('Удалено 2 сделки')
  await page.clock.fastForward(4_000)
  await deleteFromList(page, [/XRPUSDT/])
  await expect(strip(page)).toHaveCount(2)
  await expect(page.getByText('Сделок: 1')).toBeVisible()
  await strip(page).filter({ hasText: '2 сделки' }).getByRole('button', { name: 'Вернуть' }).click()
  await expect(page.getByText('Сделок: 3')).toBeVisible()
  await page.clock.fastForward(11_000)
  await expect.poll(() => deletes(db)).toEqual([[id(3)]])
  await expect(page.getByText('Сделок: 3')).toBeVisible()
  expect(db.trades.map((t) => t.symbol)).toEqual(['BTCUSDT', 'ETHUSDT', 'SOLUSDT'])
})

test('закрыли или обновили вкладку раньше — сделка осталась', async ({ page, db }) => {
  db.trades = [0, 1].map((i) => makeTrade(i))
  await fakeSupabase(page, db)
  await deleteFromPage(page, 1)
  await expect(page.getByText('Сделок: 1')).toBeVisible()
  await page.reload()
  await expect(page.getByText('Сделок: 2')).toBeVisible()
  await expect(strip(page)).toHaveCount(0)
  expect(deletes(db)).toEqual([])
})

test('вышли из аккаунта раньше — отложенное удаление не выполняется', async ({ page, db, isMobile }) => {
  test.skip(isMobile, 'на телефоне «Выйти» — в настройках')
  db.trades = [0, 1].map((i) => makeTrade(i))
  await page.clock.install()
  await fakeSupabase(page, db)
  await deleteFromPage(page, 1)
  await page.getByRole('button', { name: 'Выйти' }).click()
  await expect(strip(page)).toHaveCount(0)
  await page.clock.fastForward(15_000)
  expect(deletes(db)).toEqual([])
})

test('база не ответила — сделка снова в списке, причина и «Повторить»', async ({ page, db }) => {
  db.trades = [0, 1].map((i) => makeTrade(i))
  await page.clock.install()
  await fakeSupabase(page, db)
  let down = true
  await page.route('**/rest/v1/trades*', (r) => (down && r.request().method() === 'DELETE' ? r.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"down"}' }) : r.fallback()))
  await deleteFromPage(page, 1)
  await expect(page.getByText('Сделок: 1')).toBeVisible()
  await page.clock.fastForward(10_500)
  await expect(strip(page)).toContainText('Не удалось удалить 1 сделку')
  await expect(page.getByText('Сделок: 2')).toBeVisible()
  down = false
  await strip(page).getByRole('button', { name: 'Повторить' }).click()
  await expect.poll(() => deletes(db)).toEqual([[id(1)]])
  await expect(strip(page)).toHaveCount(0)
  await expect(page.getByText('Сделок: 1')).toBeVisible()
})

test('сделка с биржи: синхронизация в эти 10 секунд не пишет двойника, после удаления — не возвращает', async ({ page, db }) => {
  db.usage = { plan: 'pro_plus', trades_created: 3, trade_limit: null }
  const now = new Date().toISOString()
  const hourAgo = new Date(Date.now() - 3_600_000).toISOString()
  db.connections = [{ id: 'c1', exchange: 'bybit', label: null, api_key: 'AbCdEf123456', last_sync_at: now, cursor_at: hourAgo, last_error: null, key_expires_at: null, created_at: hourAgo }]
  // ту же сделку (o:bb-1) биржа отдаёт каждый раз — fixtures.ts
  db.trades = [makeTrade(1, { symbol: 'ETHUSDT', side: 'short', source: 'api', external_id: 'o:bb-1', entry_at: hourAgo, exit_at: hourAgo, pnl: 98 })]
  await page.clock.install()
  await fakeSupabase(page, db)
  const syncs = () => db.connCalls?.filter((c) => c.fn === 'touch_exchange_connection').length ?? 0
  const sync = async () => {
    const before = syncs()
    await page.getByRole('button', { name: 'Обновить', exact: true }).first().click()
    await expect.poll(syncs, { timeout: 15_000 }).toBeGreaterThan(before)
    expect(db.connCalls!.filter((c) => c.fn === 'touch_exchange_connection').at(-1)!.body.p_error).toBeNull()
  }
  await page.goto(`trades/${id(1)}`)
  await page.getByRole('button', { name: 'Удалить', exact: true }).click()
  await page.getByRole('dialog', { name: 'Удалить сделку?' }).getByRole('button', { name: 'Удалить' }).click()
  await expect(strip(page)).toBeVisible()
  await page.getByRole('link', { name: 'Биржи' }).click()
  await sync()
  // двойника нет, и вернуть всё ещё можно
  expect(db.trades.map((t) => t.external_id)).toEqual(['o:bb-1'])
  await expect(strip(page)).toBeVisible()
  await page.clock.fastForward(10_500)
  await expect.poll(() => deletes(db)).toEqual([[id(1)]])
  await sync()
  expect(db.trades).toEqual([])
})

test('файл с только что удалённой сделкой: ждём, чем кончится удаление, и предлагаем её загрузить', async ({ page, db }) => {
  db.usage = { plan: 'pro_plus', trades_created: 0, trade_limit: null }
  db.trades = [makeTrade(1, { symbol: 'BTCUSDT', external_id: 'o:1' })]
  await page.clock.install()
  await fakeSupabase(page, db)
  await page.goto('settings#account')
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Скачать сделки (CSV)' }).click()])
  const buffer = readFileSync(await file.path())
  await deleteFromPage(page, 1)
  await page.getByRole('link', { name: 'Биржи' }).click()
  await page.locator('input[type=file]').setInputFiles({ name: 'trades.csv', mimeType: 'text/csv', buffer })
  await expect(page.getByText('Проверяю, какие сделки уже есть')).toBeVisible()
  await expect(strip(page)).toBeVisible()
  await page.clock.fastForward(10_500)
  await expect(page.getByRole('button', { name: 'Импортировать 1' })).toBeVisible()
})
