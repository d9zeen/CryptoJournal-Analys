/**
 * Пополнения и выводы (0040, владелец 22.12.2026): «Настройки → Торговля → Счёт» — записать, увидеть, удалить;
 * в «Статистике» % к депозиту — от денег на счёте (стартовый 5000 $ + пополнения), на кривой капитала — отметка пополнения.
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
  // 5000 $ стартовый + 5000 $ пополнение 5 ноября → 1000 $ к 10000 $ = +10 %
  db.cashFlows = [{ id: 'cf-1', at: new Date(Date.UTC(2026, 10, 5)).toISOString(), amount: 5000, note: '' }]
  await fakeSupabase(page, db)
  await page.goto('dashboard')
  await expect(page.getByText(/\+10(,0)?\s%\sк депозиту/)).toBeVisible()
  await expect(page.locator('.eq-flow')).toHaveCount(1)
  await expect(page.locator('.recharts-wrapper text').filter({ hasText: 'Пополнение' })).toHaveText(/Пополнение\s+5\s+тыс\.\s+\$/)
  if (process.env.SHOT) await page.locator('[data-shot="equity"], .eq-draw').first().screenshot({ path: process.env.SHOT })
})
