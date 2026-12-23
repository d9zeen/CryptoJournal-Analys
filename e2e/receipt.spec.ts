/**
 * Чек сделки «Поделиться» (23.12.2026): кнопка у закрытой сделки, что написано в чеке, «Скачать» и «Скопировать», гость демо.
 * Чек — рисунок: его слова сверяем по подписи для дикторов (receiptAlt — из тех же строк, что и рисунок).
 */
import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, fakeSupabase, makeTrade, test } from './fixtures'

const trade = makeTrade(0, { symbol: 'SOLUSDT', side: 'short', leverage: 5, entry_price: 192.4, exit_price: 178.15, size_usd: 2400, fee: 3.18, pnl: 174.6, r_multiple: 2.9 })
const coins = [{ id: 'solana', symbol: 'SOL', name: 'Solana', rank: 5, price: 190, icon: 'solana.png', color: null }]

async function openReceipt(page: Page, id: unknown) {
  await page.goto(`trades/${id}`)
  await page.getByRole('button', { name: 'Поделиться' }).click()
  const dialog = page.locator('[data-receipt-dialog]')
  await expect(dialog.getByRole('button', { name: 'Скачать' })).toBeEnabled()
  return dialog
}

test('чек: пара, сторона с плечом, вход, выход, R и процент с плечом — без долларов и комиссии', async ({ page, db }) => {
  db.trades = [trade]
  db.coins = coins
  await fakeSupabase(page, db)
  const dialog = await openReceipt(page, trade.id)
  const paper = dialog.getByRole('img')
  // 174,6 $ на 480 $ своих денег (2400 / 5) — 36,4 %
  await expect(paper).toHaveAttribute('data-receipt-total', /^\+36,4\s%$/)
  const alt = (await paper.getAttribute('aria-label'))!
  expect(alt.replace(/\s/g, ' ')).toBe('Чек: SOL/USDT, Short ×5, Вход 192,4, Выход 178,15, Риск / прибыль +2,90R, итого +36,4 %')
  expect(alt).not.toMatch(/\$|3,18|174|2 ?400/)
  // бумага правда нарисована: в середине есть и фон, и текст
  const colors = await paper.evaluate((c: HTMLCanvasElement) => new Set(new Uint32Array(c.getContext('2d')!.getImageData(0, 0, c.width, c.height / 2).data.buffer)).size)
  expect(colors).toBeGreaterThan(5)

  await dialog.getByRole('button', { name: 'Закрыть' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Поделиться' })).toBeFocused()
})

test('«Скачать» — PNG с парой в названии, «Скопировать» — та же картинка в буфере', async ({ page, db, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  db.trades = [trade]
  db.coins = coins
  await fakeSupabase(page, db)
  const dialog = await openReceipt(page, trade.id)
  const [file] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Скачать' }).click()])
  expect(file.suggestedFilename()).toBe('cryptohex-SOLUSDT.png')
  const png = readFileSync(await file.path())
  expect(png.subarray(1, 4).toString()).toBe('PNG')
  // ширина — 436 точек × 3: чек крупный и чёткий в ленте
  expect(png.readUInt32BE(16)).toBe(1308)

  await dialog.getByRole('button', { name: 'Скопировать' }).click()
  await expect(dialog.getByRole('button', { name: 'Скопировано' })).toBeVisible()
  const copied = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read()
    return (await createImageBitmap(await item.getType('image/png'))).width
  })
  expect(copied).toBe(1308)
})

test('браузер не дал скопировать — понятный текст, «Скопировано» не показываем', async ({ page, db }) => {
  await page.addInitScript(() => {
    navigator.clipboard.write = () => Promise.reject(new DOMException('no', 'NotAllowedError'))
  })
  db.trades = [trade]
  await fakeSupabase(page, db)
  const dialog = await openReceipt(page, trade.id)
  await dialog.getByRole('button', { name: 'Скопировать' }).click()
  await expect(dialog.getByRole('alert')).toContainText('Нажмите «Скачать»')
  await expect(dialog.getByRole('button', { name: 'Скопировать' })).toBeVisible()
})

test('нет плеча и R — процент без плеча, без «×» и без строки R', async ({ page, db }) => {
  const plain = makeTrade(1, { symbol: 'BTCUSDT', side: 'long', leverage: 1, entry_price: 100, exit_price: 98.5, size_usd: 3000, pnl: -43.2, r_multiple: null, stop_loss: null })
  db.trades = [plain]
  await fakeSupabase(page, db)
  const dialog = await openReceipt(page, plain.id)
  const alt = (await dialog.getByRole('img').getAttribute('aria-label'))!.replace(/\s/g, ' ')
  expect(alt).toBe('Чек: BTC/USDT, Long, Вход 100, Выход 98,5, итого −1,44 %')
})

test('открытая и новая сделка — без «Поделиться»; гостю демо чек доступен', async ({ page, db }) => {
  const open = makeTrade(2, { exit_at: null, exit_price: null, pnl: null, r_multiple: null })
  db.guest = true
  db.trades = [open, trade]
  await fakeSupabase(page, db)
  await page.goto(`trades/${open.id}`)
  await expect(page.getByRole('button', { name: 'Удалить', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Поделиться' })).toHaveCount(0)
  await page.goto('trades/new')
  await expect(page.getByRole('heading', { name: 'Новая сделка' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Поделиться' })).toHaveCount(0)
  const dialog = await openReceipt(page, trade.id)
  await expect(dialog.getByRole('img')).toHaveAttribute('data-receipt-total', /36,4/)
})
