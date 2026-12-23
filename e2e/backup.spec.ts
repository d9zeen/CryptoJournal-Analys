// Резервная копия туда и обратно (аудит 23.12.2026): скачал сделки → всё удалил → загрузил файл → сделки на месте, с тегами, стопом и заметкой
import fs from 'node:fs'
import { test, expect, fakeSupabase, makeTrade } from './fixtures'

test('скачанный файл сделок возвращает их обратно; второй раз тот же файл ничего не добавляет', async ({ page, db }) => {
  db.listNames = ['Пробой', 'Азарт', 'FOMO']
  db.usage = { plan: 'pro_plus', trades_created: 0, trade_limit: null }
  db.trades = [
    makeTrade(1, { symbol: 'BTCUSDT', exchange: 'bybit', external_id: 'o:1', setup_id: 's1', emotion_id: 's2', stop_loss: 95, note: 'Зашёл; рано', trade_mistakes: [{ tag_id: 's3' }] }),
    makeTrade(2, { symbol: 'ETHUSDT', exchange: 'okx', external_id: null, side: 'short', pnl: -77.5 }),
  ]
  await fakeSupabase(page, db)
  await page.goto('settings#account')
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Скачать сделки (CSV)' }).click()])
  const buffer = fs.readFileSync(await file.path())

  db.trades = []
  await page.goto('import')
  await page.locator('input[type=file]').setInputFiles({ name: 'bybit.csv', mimeType: 'text/csv', buffer })
  await expect(page.getByText('Это ваша выгрузка из CryptoHex')).toBeVisible()
  // страница сама доехала до предпросмотра — кнопка на экране
  await expect(page.getByRole('button', { name: 'Импортировать 2' })).toBeInViewport()
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT })
  await page.getByRole('button', { name: 'Импортировать 2' }).click()
  await expect(page.locator('[data-import-done]')).toBeVisible()

  const rows = db.inserted.filter((x) => x.table === 'trades').flatMap((x) => x.body as Record<string, unknown>[])
  expect(rows).toHaveLength(2)
  const btc = rows.find((r) => r.symbol === 'BTCUSDT')!
  expect(btc).toMatchObject({ exchange: 'bybit', external_id: 'o:1', setup_id: 's1', emotion_id: 's2', stop_loss: 95, note: 'Зашёл; рано' })
  expect(btc).not.toHaveProperty('names') // такой колонки в базе нет
  expect(rows.find((r) => r.symbol === 'ETHUSDT')).toMatchObject({ exchange: 'okx', side: 'short', pnl: -77.5 })
  const links = db.inserted.filter((x) => x.table.endsWith('trade_mistakes')).flatMap((x) => x.body as { trade_id: string; tag_id: string }[])
  expect(links).toEqual([{ trade_id: btc.id, tag_id: 's3' }])

  // тот же файл ещё раз — всё уже есть
  await page.goto('import')
  await page.locator('input[type=file]').setInputFiles({ name: 'cryptohex-trades.csv', mimeType: 'text/csv', buffer })
  await expect(page.getByText('Это ваша выгрузка из CryptoHex')).toBeVisible()
  await expect(page.getByText('Уже есть: 2')).toBeVisible()
})

test('портфель скачивается файлом — со всеми монетами, и мелочью тоже', async ({ page, db }) => {
  db.coins = [
    { id: 'bitcoin', symbol: 'BTC', name: 'Bitcoin', rank: 1, price: 100000, change_24h: 1, change_7d: 2, spark: null, icon: null },
    { id: 'pepe', symbol: 'PEPE', name: 'Pepe', rank: 40, price: 0.00001, change_24h: 0, change_7d: 0, spark: null, icon: null },
  ]
  db.holdings = [
    { id: 'h1', connection_id: null, account: 'manual', symbol: 'BTC', amount: 0.5, value_usd: null, note: null, updated_at: '2026-12-20T00:00:00Z' },
    { id: 'h2', connection_id: null, account: 'manual', symbol: 'PEPE', amount: 1000, value_usd: null, note: null, updated_at: '2026-12-20T00:00:00Z' },
  ]
  db.costs = [{ symbol: 'BTC', avg_price: 80000 }]
  await fakeSupabase(page, db)
  await page.goto('settings#account')
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Скачать портфель (CSV)' }).click()])
  expect(file.suggestedFilename()).toMatch(/^cryptohex-portfolio-\d{4}-\d{2}-\d{2}\.csv$/)
  const lines = fs.readFileSync(await file.path(), 'utf8').replace(/^\uFEFF/, '').trim().split('\r\n')
  expect(lines[0]).toBe('symbol;name;where;amount;avg_price;avg_source;price;value_usd;pnl_usd;pnl_pct;share_pct')
  expect(lines[1]).toBe('BTC;Bitcoin;manual: 0.5;0.5;80000;manual;100000;50000;10000;25;100')
  expect(lines[2]).toMatch(/^PEPE;Pepe;manual: 1000;1000;;;0\.00001;0\.01;/)
  await expect(page.getByText('Готово: выгружено монет — 2.')).toBeVisible()
})
