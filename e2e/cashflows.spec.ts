/**
 * Пополнения и выводы (0040, владелец 22.12.2026): «Настройки → Торговля → Счёт» — записать, увидеть, удалить;
 * в «Статистике» % к депозиту — каждая сделка к депозиту на её момент (стартовый 5000 $ + пополнения), на кривой капитала — отметка пополнения.
 * Аудит 22.12.2026: просадка от денег на счёте, вывод прибыли не выключает лимит, подсказка риска видит пополнения, двойной Enter.
 */
import { test, expect, fakeSupabase, makeTrade } from './fixtures'

test('записать пополнение и вывод, итог на счёте, удалить', async ({ page, db }) => {
  await fakeSupabase(page, db)
  await page.goto('settings')
  const box = page.locator('[data-cash-flows]')
  await expect(box).toContainText('Пополнения и выводы')
  await box.locator('[data-flow-add]').click()
  const form = box.locator('[data-flow-form]')
  // пустая сумма — ошибка, не сохраняем
  await form.getByRole('button', { name: 'Добавить' }).click()
  await expect(form.getByRole('alert')).toHaveText('Укажите сумму больше нуля.')
  await form.getByLabel('Сумма, $').fill('1000')
  await form.getByLabel('Сумма, $').press('Enter')
  await expect(box.locator('[data-flow]')).toHaveCount(1)
  await expect(box.locator('[data-flow]').first()).toContainText(/Пополнение\s*\+1\s000,00\s\$/)
  // Enter в поле не отправил общую форму «Торговли»
  expect(db.inserted.filter((r) => r.table === '/rest/v1/profiles')).toHaveLength(0)
  await box.locator('[data-flow-add]').click()
  await form.getByRole('radio', { name: 'Вывод' }).click()
  await form.getByLabel('Сумма, $').fill('300')
  await form.getByLabel('Заметка').fill('на жизнь')
  await form.getByRole('button', { name: 'Добавить' }).click()
  await expect(box.locator('[data-flow]')).toHaveCount(2)
  await expect(box.locator('[data-capital]')).toContainText(/5\s700,00\s\$.*1\s000,00\s\$.*300,00\s\$/)
  await expect(box.locator('[data-flow]').filter({ hasText: 'на жизнь' })).toContainText(/Вывод\s*−300,00\s\$/)
  // удалить — с подтверждением
  await box.locator('[data-flow]').filter({ hasText: 'на жизнь' }).hover()
  await box.locator('[data-flow]').filter({ hasText: 'на жизнь' }).getByRole('button', { name: 'Удалить' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Удалить' }).click()
  await expect(box.locator('[data-flow]')).toHaveCount(1)
  expect(db.cashFlows).toHaveLength(1)
})

test('в «Статистике» % к депозиту — с пополнением, на кривой капитала — его отметка', async ({ page, db }, info) => {
  test.skip(info.project.name !== 'desktop', 'кривая с отметками — проверяем на компьютере')
  const at = (d: number) => new Date(Date.UTC(2026, 10, d, 10)).toISOString()
  db.trades = [makeTrade(0, { entry_at: at(2), exit_at: at(2), pnl: 200 }), makeTrade(1, { entry_at: at(10), exit_at: at(10), pnl: 400 }), makeTrade(2, { entry_at: at(20), exit_at: at(20), pnl: 400 })]
  // 200 $ к 5000 $ + после пополнения 5 ноября дважды 400 $ к 10000 $ = 4 + 4 + 4 = +12 %
  db.cashFlows = [{ id: 'cf-1', at: new Date(Date.UTC(2026, 10, 5)).toISOString(), amount: 5000, note: '' }]
  await fakeSupabase(page, db)
  await page.goto('dashboard')
  await expect(page.getByText(/\+12(,0)?\s%\sк депозиту/)).toBeVisible()
  await expect(page.locator('.eq-flow')).toHaveCount(1)
  await expect(page.locator('.recharts-wrapper text').filter({ hasText: 'Пополнение' })).toHaveText(/Пополнение\s+5\s+тыс\.\s+\$/)
  if (process.env.SHOT) await page.locator('[data-shot="equity"], .eq-draw').first().screenshot({ path: process.env.SHOT })
})

/** Сегодня / прошлый месяц — чтобы «Месяц» всегда брал только свежую сделку */
const now = () => new Date().toISOString()
const prevMonth = () => {
  const d = new Date()
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 10, 10)).toISOString()
}

test('просадка месяца — от денег на счёте вместе с прошлой прибылью, а не от одного депозита', async ({ page, db }) => {
  // депозит 5000, раньше заработано 15000; в этом месяце −10000 → 50 %, а не 200 %
  db.trades = [makeTrade(0, { entry_at: prevMonth(), exit_at: prevMonth(), pnl: 15000 }), makeTrade(1, { entry_at: now(), exit_at: now(), pnl: -10000 })]
  await fakeSupabase(page, db)
  await page.goto('dashboard')
  await page.getByRole('radio', { name: 'Месяц', exact: true }).click()
  await expect(page.getByText(/−200\s%\sк депозиту/)).toBeVisible()
  await expect(page.locator('[data-shot="keys"]')).toContainText(/Макс\. просадка\s*−50\s%/)
})

test('вывел прибыль больше депозита — дневной лимит в % работает; подсказка риска видит пополнение', async ({ page, db }) => {
  db.trading = { risk_unit: 'pct', risk_per_trade: 1, daily_loss_limit: 3 }
  // 5000 + 5000 пополнение, заработано 20000, выведено 12000 (всё — прибыль) → депозит 10000, лимит 300 $, сегодня −400 $
  db.trades = [makeTrade(0, { entry_at: prevMonth(), exit_at: prevMonth(), pnl: 20400 }), makeTrade(1, { entry_at: now(), exit_at: now(), pnl: -400 })]
  db.cashFlows = [
    { id: 'cf-1', at: prevMonth(), amount: 5000, note: '' },
    { id: 'cf-2', at: prevMonth(), amount: -12000, note: '' },
  ]
  await fakeSupabase(page, db)
  await page.goto('settings')
  await expect(page.locator('[data-capital]')).toContainText(/вложено 10\s000,00\s\$.*из них прибыль — 12\s000,00\s\$/)
  await expect(page.getByText(/100,00\s\$ от депозита/).first()).toBeVisible()
  await expect(page.getByText(/300,00\s\$ от депозита/).first()).toBeVisible()
  await expect(page.locator('[data-loss-limit]')).toBeVisible()
})

test('двойной Enter записывает пополнение один раз', async ({ page, db }) => {
  await fakeSupabase(page, db)
  await page.goto('settings')
  const box = page.locator('[data-cash-flows]')
  await box.locator('[data-flow-add]').click()
  const sum = box.getByLabel('Сумма, $')
  await sum.fill('1000')
  await sum.evaluate((el) => {
    for (let i = 0; i < 3; i++) el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  })
  await expect(box.locator('[data-flow]')).toHaveCount(1)
  await page.waitForTimeout(300)
  expect(db.cashFlows).toHaveLength(1)
})
