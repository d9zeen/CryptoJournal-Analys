import { test, expect, fakeSupabase, makeTrade } from './fixtures'

/** Аудит 04.12.2026, п. 26–27: подписи осей и итог кривой не обрезаются, минус — «−», не дефис */
test('графики «Статистики»: большие суммы видны целиком', async ({ page, db }, info) => {
  const at = (d: string) => new Date(`${d}T12:00:00Z`).toISOString()
  db.trades = [
    makeTrade(0, { entry_at: at('2026-10-01'), exit_at: at('2026-10-01'), pnl: 650_000 }),
    makeTrade(1, { entry_at: at('2026-10-02'), exit_at: at('2026-10-02'), pnl: -1_300_000 }),
    makeTrade(2, { entry_at: at('2026-10-03'), exit_at: at('2026-10-03'), pnl: 20_464_356.24 }),
  ]
  await fakeSupabase(page, db)
  await page.goto('dashboard')
  await expect(page.getByRole('heading', { name: 'Кривая капитала' })).toBeVisible()
  const ticks = page.locator('.recharts-yAxis-tick-labels text')
  await expect(ticks.first()).toBeVisible()
  // каждая подпись оси Y — внутри своего графика (слева не срезана)
  const clipped = await page.evaluate(() =>
    [...document.querySelectorAll('.recharts-yAxis-tick-labels text')].flatMap((el) => {
      const svg = el.closest('svg')!.getBoundingClientRect()
      const r = el.getBoundingClientRect()
      return r.left < svg.left - 0.5 ? [el.textContent] : []
    }),
  )
  expect(clipped).toEqual([])
  // итог кривой капитала справа — целиком, со знаком доллара
  if (info.project.name === 'desktop') {
    const end = page.locator('text.recharts-label').filter({ hasText: /19\s814/ })
    await expect(end).toHaveText(/\+19\s814\s356,24\s\$/)
    const out = await end.evaluate((el) => el.getBoundingClientRect().right - el.closest('svg')!.getBoundingClientRect().right)
    expect(out).toBeLessThanOrEqual(0.5)
  }
})

test('оси в минусе: «−1 млн $», а не «-1 млн $»', async ({ page, db }) => {
  db.trades = [makeTrade(0, { pnl: 650_000 }), makeTrade(1, { pnl: -1_300_000 })]
  await fakeSupabase(page, db)
  await page.goto('dashboard')
  const ticks = page.locator('.recharts-yAxis-tick-labels text')
  await expect(ticks.first()).toBeVisible()
  const texts = await ticks.allTextContents()
  expect(texts.join(' ')).not.toContain('-')
  expect(texts.some((s) => s.includes('−'))).toBe(true)
})
