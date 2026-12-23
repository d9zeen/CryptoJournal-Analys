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
