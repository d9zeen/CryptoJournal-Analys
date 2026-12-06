/**
 * Оплата тарифов криптой на кошелёк владельца (0029) — в окне «Купить» вкладки «Подписка» (CheckoutDialog):
 * срок → чем платить → точная сумма с хвостом, адрес, QR, ожидание → «Оплачено!»; «Твоя подписка» — кнопка и история; админка.
 */
import { test, expect, fakeSupabase } from './fixtures'

const TRON = 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE'
const EVM = '0x1111111111111111111111111111111111111111'
const TON = 'UQBvW8Z5huBkMJYdnfAEM5JqTNkuWX3diqYENkWsIL0XggGG'
const SOL = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'

test('оплата не включена — в окне «Купить» кнопка неактивна, «скоро»', async ({ page, db }) => {
  await fakeSupabase(page, db)
  await page.goto('plans')
  await page.locator('[data-plan="pro_plus"]').getByRole('button', { name: 'Купить' }).click()
  const dlg = page.getByRole('dialog', { name: 'Оформление подписки' })
  await expect(dlg.getByRole('button', { name: 'Перейти к оплате' })).toBeDisabled()
  await expect(dlg.locator('[data-pay-method]')).toHaveCount(0)
})

test('«Купить» Pro Plus на год в USDC BNB Chain: точная сумма, адрес, QR; сервер увидел перевод — «Оплачено!»', async ({ page, db }) => {
  db.pay = { tron_address: TRON, evm_address: EVM, enabled: true }
  await fakeSupabase(page, db)
  await page.goto('plans')
  await page.locator('[data-plan="pro_plus"]').getByRole('button', { name: 'Купить' }).click()
  const dlg = page.getByRole('dialog', { name: 'Оформление подписки' })
  await dlg.getByRole('radio', { name: /12 месяцев/ }).click()
  await expect(dlg).toContainText(/К оплате\s*201\s\$/)
  // 4 способа: TRON USDT, BNB USDT, BNB USDC, Base USDC (адресов TON / Solana нет — их способов нет)
  await expect(dlg.locator('[data-pay-method]')).toHaveCount(4)
  await expect(dlg.locator('[data-pay-tail-note]')).toContainText('без округления')
  await dlg.locator('[data-pay-method="bsc:USDC"]').click()
  await dlg.getByRole('button', { name: 'Перейти к оплате' }).click()
  await expect(dlg.locator('[data-pay-amount]')).toContainText('201.0047')
  await expect(dlg.locator('[data-pay-amount]')).toContainText('USDC')
  await expect(dlg.locator('[data-pay-address]')).toHaveText(EVM)
  await expect(dlg.locator(`[data-qr="${EVM}"]`)).toBeVisible()
  await expect(dlg).toContainText('Только в сети BNB Chain (BEP-20)')
  await expect(dlg.locator('[data-pay-exact]')).toContainText('Отправите просто 201\u00a0USDC — подписка не включится сама')
  await expect(dlg).toContainText('Ждём перевод')
  expect(db.payCalls?.[0]).toMatchObject({ fn: 'create_invoice', body: { p_plan: 'pro_plus', p_months: 12, p_network: 'bsc', p_token: 'USDC' } })
  // сервер (pay-watcher) нашёл перевод и провёл счёт
  Object.assign(db.invoices![0], { status: 'paid', paid_at: new Date().toISOString(), paid_until: '2027-12-01T00:00:00Z', tx_hash: '0xabc' })
  await expect(dlg.locator('[data-pay-paid]')).toContainText('Оплачено! Pro Plus до 01.12.2027', { timeout: 15_000 })
  await dlg.getByRole('button', { name: 'Готово' }).click()
  await expect(dlg).toBeHidden()
})

test('ссылка из плашки «тариф заканчивается» (?pay=pro) сразу открывает «Купить»; только TRON — один способ', async ({ page, db }) => {
  db.pay = { tron_address: TRON, evm_address: null, enabled: true }
  await fakeSupabase(page, db)
  await page.goto('plans?pay=pro')
  const dlg = page.getByRole('dialog', { name: 'Оформление подписки' })
  await expect(dlg).toContainText('Pro')
  await dlg.getByRole('radio', { name: /1 месяц/ }).click()
  await expect(dlg.locator('[data-pay-method]')).toHaveCount(1)
  await dlg.getByRole('button', { name: 'Перейти к оплате' }).click()
  await expect(dlg.locator('[data-pay-amount]')).toContainText('12.0047 USDT')
  await expect(dlg.locator('[data-pay-address]')).toHaveText(TRON)
})

test('«Ваша подписка» (настройки → «Тариф»): «Продлить» и история оплат', async ({ page, db }) => {
  db.pay = { tron_address: TRON, evm_address: EVM, enabled: true }
  db.usage = { plan: 'pro_plus', trades_created: 3, trade_limit: null }
  db.planUntil = new Date(Date.now() + 20 * 86_400_000).toISOString()
  db.invoices = [{ id: 'old', plan: 'pro_plus', months: 1, network: 'tron', token: 'USDT', amount: '19.004700', address: TRON, status: 'paid', created_at: '2026-11-01T10:00:00Z', expires_at: '2026-11-01T11:00:00Z', paid_at: '2026-11-01T10:05:00Z', tx_hash: 't', paid_until: '2026-12-01T10:05:00Z' }]
  await fakeSupabase(page, db)
  await page.goto('settings#plan')
  const box = page.locator('[data-pay-box]')
  await expect(box.locator('[data-pay-history]')).toContainText('Pro Plus · 1 мес · 19.0047 USDT')
  await box.getByRole('button', { name: 'Продлить' }).click()
  const dlg = page.getByRole('dialog', { name: 'Оформление подписки' })
  await expect(dlg).toContainText(/К оплате\s*201\s\$/) // по умолчанию — год
})

test('«Настройки → Тариф»: окно оплаты с QR не грузится, пока «Купить» не нажали (аудит 04.12.2026)', async ({ page, db }) => {
  db.pay = { tron_address: TRON, evm_address: EVM, enabled: true }
  const chunks: string[] = []
  page.on('request', (r) => {
    const m = /\/assets\/(CheckoutDialog|PayFlow|QrCode)[-\w]*\.js$/.exec(r.url())
    if (m) chunks.push(m[1])
  })
  await fakeSupabase(page, db)
  await page.goto('settings#plan')
  await expect(page.getByRole('button', { name: /Продлить|Купить|Оплатить/ }).first()).toBeVisible()
  await page.waitForLoadState('networkidle')
  expect(chunks).toEqual([])
  await page.getByRole('button', { name: /Продлить|Купить|Оплатить/ }).first().click()
  await expect(page.getByRole('dialog', { name: 'Оформление подписки' })).toBeVisible()
  expect(chunks.length).toBeGreaterThan(0)
})

test('счёт истёк: «Счёт истёк» сверху, сумма / адрес / QR погашены и не нажимаются; опрос остановлен (аудит 04.12.2026)', async ({ page, db }) => {
  db.pay = { tron_address: TRON, evm_address: EVM, enabled: true }
  await page.clock.install()
  await fakeSupabase(page, db)
  let polls = 0
  page.on('request', (r) => {
    if (r.url().includes('/rest/v1/payment_invoices') && r.url().includes('id=eq.')) polls++
  })
  await page.goto('plans')
  await page.locator('[data-plan="pro_plus"]').getByRole('button', { name: 'Купить' }).click()
  const dlg = page.getByRole('dialog', { name: 'Оформление подписки' })
  await dlg.getByRole('button', { name: 'Перейти к оплате' }).click()
  await expect(dlg.locator('[data-pay-amount]')).toBeVisible()
  // прошёл час
  db.invoices![0].expires_at = new Date(Date.now() - 1000).toISOString()
  await page.clock.fastForward('01:01:00')
  const top = dlg.locator('[data-pay-expired]')
  await expect(top).toContainText('Время счёта вышло')
  // «Время счёта вышло» — выше суммы
  expect((await top.boundingBox())!.y).toBeLessThan((await dlg.locator('[data-pay-amount]').boundingBox())!.y)
  // сумма, адрес и QR — недоступны (inert) и бледные; кнопок «Копировать» в доступном дереве нет
  await expect(dlg.locator('[data-pay-address]').locator('xpath=ancestor::*[@inert][1]')).toHaveCount(1)
  await expect(dlg.getByRole('button', { name: /Копировать/ })).toHaveCount(0)
  // опрос счёта больше не идёт
  const before = polls
  await page.clock.fastForward('00:01:00')
  await page.waitForTimeout(300)
  expect(polls).toBe(before)
})

test('закрыл окно с открытым счётом — «Купить» снова показывает тот же счёт, второй не создаётся (аудит 04.12.2026)', async ({ page, db }) => {
  db.pay = { tron_address: TRON, evm_address: EVM, enabled: true }
  await fakeSupabase(page, db)
  await page.goto('plans')
  const buy = page.locator('[data-plan="pro_plus"]').getByRole('button', { name: 'Купить' })
  await buy.click()
  const dlg = page.getByRole('dialog', { name: 'Оформление подписки' })
  await dlg.getByRole('button', { name: 'Перейти к оплате' }).click()
  await expect(dlg.locator('[data-invoice="inv-1"]')).toBeVisible()
  await dlg.getByRole('button', { name: 'Закрыть' }).last().click()
  await expect(dlg).toBeHidden()
  await buy.click()
  await expect(dlg.locator('[data-invoice="inv-1"]')).toBeVisible()
  await expect(dlg.locator('[data-pay-amount]')).toContainText('201.0047')
  expect((db.payCalls ?? []).filter((c) => c.fn === 'create_invoice')).toHaveLength(1)
})

test('гость демо: в окне «Купить» оплаты нет', async ({ page, db }) => {
  db.guest = true
  db.pay = { tron_address: TRON, evm_address: EVM, enabled: true }
  await fakeSupabase(page, db)
  await page.goto('plans')
  await page.locator('[data-plan="pro_plus"]').getByRole('button', { name: 'Купить' }).click()
  const dlg = page.getByRole('dialog', { name: 'Оформление подписки' })
  await expect(dlg.locator('[data-pay-method]')).toHaveCount(0)
  await expect(dlg).toContainText('Оплата — в своём аккаунте, не в демо.')
})

test('0034: USDT · TON и USDC · Solana — свой адрес и сеть; порядок способов', async ({ page, db }) => {
  db.pay = { tron_address: TRON, evm_address: EVM, ton_address: TON, sol_address: SOL, enabled: true }
  await fakeSupabase(page, db)
  await page.goto('plans')
  await page.locator('[data-plan="pro"]').getByRole('button', { name: 'Купить' }).click()
  const dlg = page.getByRole('dialog', { name: 'Оформление подписки' })
  await dlg.getByRole('radio', { name: /1 месяц/ }).click()
  const methods = dlg.locator('[data-pay-method]')
  await expect(methods).toHaveCount(7)
  expect(await methods.evaluateAll((els) => els.map((e) => e.getAttribute('data-pay-method')))).toEqual(['tron:USDT', 'ton:USDT', 'solana:USDT', 'solana:USDC', 'bsc:USDT', 'bsc:USDC', 'base:USDC'])
  await expect(dlg.locator('[data-pay-method="ton:USDT"]')).toHaveText('USDT · TON')
  await dlg.locator('[data-pay-method="ton:USDT"]').click()
  await dlg.getByRole('button', { name: 'Перейти к оплате' }).click()
  await expect(dlg.locator('[data-pay-amount]')).toContainText('12.0047 USDT')
  await expect(dlg.locator('[data-pay-address]')).toHaveText(TON)
  await expect(dlg.locator(`[data-qr="${TON}"]`)).toBeVisible()
  await expect(dlg).toContainText('Только в сети TON.')
  expect(db.payCalls?.at(-1)).toMatchObject({ fn: 'create_invoice', body: { p_network: 'ton', p_token: 'USDT' } })
})

test('0034: USDC · Solana — адрес Solana; включён только TON — способов Solana нет', async ({ page, db }) => {
  db.pay = { tron_address: null, evm_address: null, ton_address: null, sol_address: SOL, enabled: true }
  await fakeSupabase(page, db)
  await page.goto('plans?pay=pro')
  const dlg = page.getByRole('dialog', { name: 'Оформление подписки' })
  await dlg.getByRole('radio', { name: /1 месяц/ }).click()
  await expect(dlg.locator('[data-pay-method]')).toHaveCount(2)
  await dlg.locator('[data-pay-method="solana:USDC"]').click()
  await dlg.getByRole('button', { name: 'Перейти к оплате' }).click()
  await expect(dlg.locator('[data-pay-amount]')).toContainText('12.0047 USDC')
  await expect(dlg.locator('[data-pay-address]')).toHaveText(SOL)
  await expect(dlg).toContainText('Только в сети Solana.')

  db.pay = { tron_address: null, evm_address: null, ton_address: TON, sol_address: null, enabled: true }
  db.invoices = []
  await page.goto('plans?pay=pro')
  const dlg2 = page.getByRole('dialog', { name: 'Оформление подписки' })
  await expect(dlg2.locator('[data-pay-method]')).toHaveCount(1)
  await expect(dlg2.locator('[data-pay-method="ton:USDT"]')).toBeVisible()
  await expect(dlg2.locator('[data-pay-method^="solana:"]')).toHaveCount(0)
})

test('админка: кривой адрес не сохраняется; сохранил кошельки; перевод без счёта — привязать к счёту', async ({ page, db }) => {
  db.isAdmin = true
  db.adminUsers = []
  db.pay = { tron_address: null, evm_address: null, enabled: false }
  db.invoices = [{ id: 'inv-9', email: 'buyer@example.com', plan: 'pro_plus', months: 1, network: 'tron', token: 'USDT', amount: '19.004700', address: TRON, status: 'pending', created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 3600_000).toISOString(), paid_at: null, tx_hash: null, paid_until: null }]
  db.orphans = [{ id: 'tr-1', network: 'tron', token: 'USDT', tx_hash: 'abc123', from_addr: 'Tx', amount: '19.000000', seen_at: new Date().toISOString() }]
  await fakeSupabase(page, db)
  await page.goto('admin')
  const box = page.locator('[data-admin-pay]')
  await box.getByLabel('Адрес TRON (для USDT TRC-20)').fill('not-an-address')
  await expect(box.getByRole('button', { name: 'Сохранить' })).toBeDisabled()
  await box.getByLabel('Адрес TRON (для USDT TRC-20)').fill(TRON)
  await box.getByLabel('Адрес 0x… (BNB Chain и Base)').fill(EVM)
  await box.getByLabel('Адрес TON (для USDT)').fill('0:b113a994b5024a16719f69139328eb759596c38a25f59028b146fecdc3621dfe')
  await expect(box.getByRole('button', { name: 'Сохранить' })).toBeDisabled() // raw-адрес TON не годится: нужен UQ… / EQ…
  await box.getByLabel('Адрес TON (для USDT)').fill(TON)
  await box.getByLabel('Адрес Solana (USDT и USDC)').fill('0x' + '1'.repeat(40))
  await expect(box.getByRole('button', { name: 'Сохранить' })).toBeDisabled()
  await box.getByLabel('Адрес Solana (USDT и USDC)').fill(SOL)
  await box.locator('label').filter({ hasText: 'Оплата включена' }).click()
  await box.getByRole('button', { name: 'Сохранить' }).click()
  await expect(box.getByText('Сохранено')).toBeVisible()
  expect(db.payCalls?.find((c) => c.fn === 'admin_set_payment_settings')?.body).toMatchObject({ p_tron: TRON, p_evm: EVM, p_ton: TON, p_sol: SOL, p_enabled: true })
  const orphans = page.locator('[data-admin-orphans]')
  await expect(orphans).toContainText('19 USDT')
  await orphans.getByRole('button', { name: 'Привязать' }).click()
  await expect.poll(() => db.payCalls?.find((c) => c.fn === 'admin_attach_transfer')?.body).toMatchObject({ p_transfer: 'tr-1', p_invoice: 'inv-9' })
})
