// Телефон (аудит 22.12.2026, «чтобы просто работало»): поля не мельче 16px — иначе iPhone увеличивает страницу при нажатии;
// открыто окно — страница под ним не прокручивается; галочка сделки — зона нажатия 40px; в шапке сделки плашка пары не сжата
import { test, expect, fakeSupabase, makeTrade } from './fixtures'

test.describe('телефон: основы', () => {
  test.skip(({ isMobile }) => !isMobile, 'только телефон')

  test('поля 16px, окно держит страницу, крупная галочка, плашка пары', async ({ page, db }) => {
    const day = new Date()
    day.setUTCDate(Math.max(1, day.getUTCDate() - 1))
    db.trades = Array.from({ length: 30 }, (_, i) => makeTrade(i, i === 0 ? { exit_time: day.toISOString(), entry_time: day.toISOString() } : {}))
    await fakeSupabase(page, db)

    await page.goto('trades')
    const search = page.getByPlaceholder('Поиск по паре')
    await expect(search).toBeVisible()
    expect(await search.evaluate((el) => getComputedStyle(el).fontSize)).toBe('16px')
    const box = (await page.locator('label:has(input[type=checkbox][aria-label^="Выбрать сделку"])').first().boundingBox())!
    expect(box.width).toBeGreaterThanOrEqual(40)
    expect(box.height).toBeGreaterThanOrEqual(44)

    await page.goto(`trades/${db.trades[1].id}`)
    const chip = page.locator('h1 [data-coin-chip]')
    await expect(chip).toContainText('/USDT')

    await page.goto('calendar')
    await page.locator(`[data-day="${day.toISOString().slice(0, 10)}"]`).click()
    await expect(page.locator('dialog[open]')).toBeVisible()
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflow)).toBe('hidden')
    await page.keyboard.press('Escape')
    await expect(page.locator('dialog[open]')).toHaveCount(0)
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflow)).not.toBe('hidden')
  })
})
