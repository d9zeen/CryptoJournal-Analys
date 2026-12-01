/**
 * Оплата тарифов криптой на кошелёк владельца (0029): кнопки на «Тарифах» и в настройках, окно оплаты (сумма, адрес, QR, ожидание),
 * оплачено — «Оплачено!», админка (кошельки, переводы без счёта).
 */
import { test, expect, fakeSupabase } from './fixtures'

const TRON = 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE'
const EVM = '0x1111111111111111111111111111111111111111'

test('оплата выключена — на «Тарифах» нет кнопок оплаты', async ({ page, db }) => {
  await fakeSupabase(page, db)
  await page.goto('plans')
  await expect(page.getByRole('heading', { name: 'Тарифы' })).toBeVisible()
  await expect(page.locator('[data-pay-row]')).toHaveCount(0)
})

test('«Тарифы» → «Оплатить» Pro Plus на год в USDC BNB Chain: точная сумма, адрес, QR; сервер увидел перевод — «Оплачено!»', async ({ page, db }) => {
  db.pay = { tron_address: TRON, evm_address: EVM, enabled: true }
  await fakeSupabase(page, db)
  await page.goto('plans')
  await page.locator('[data-pay="pro_plus"]').click()
  const dlg = page.locator('[data-pay-dialog]')
  await expect(dlg.getByRole('heading', { name: 'Оплата Pro Plus' })).toBeVisible()
  // 4 способа: TRON USDT, BNB USDT, BNB USDC, Base USDC
  await expect(dlg.locator('[data-pay-method]')).toHaveCount(4)
  await dlg.getByRole('radio', { name: /1 год/ }).click()
  await dlg.locator('[data-pay-method="bsc:USDC"]').click()
  await dlg.getByRole('button', { name: 'Показать, куда платить' }).click()
  await expect(dlg.locator('[data-pay-amount]')).toContainText('144.0047')
  await expect(dlg.locator('[data-pay-amount]')).toContainText('USDC')
  await expect(dlg.locator('[data-pay-address]')).toHaveText(EVM)
  await expect(dlg.locator(`[data-qr="${EVM}"]`)).toBeVisible()
  await expect(dlg).toContainText('Только в сети BNB Chain (BEP-20)')
  await expect(dlg).toContainText('Ждём перевод')
  expect(db.payCalls?.[0]).toMatchObject({ fn: 'create_invoice', body: { p_plan: 'pro_plus', p_period: 'year', p_network: 'bsc', p_token: 'USDC' } })
  // сервер (pay-watcher) нашёл перевод и провёл счёт
  Object.assign(db.invoices![0], { status: 'paid', paid_at: new Date().toISOString(), paid_until: '2027-12-01T00:00:00Z', tx_hash: '0xabc' })
  await expect(dlg.locator('[data-pay-paid]')).toContainText('Оплачено! Pro Plus до 01.12.2027', { timeout: 15_000 })
  await dlg.getByRole('button', { name: 'Готово' }).click()
  await expect(dlg).toHaveCount(0)
})

test('ссылка из плашки «тариф заканчивается» (?pay=pro) сразу открывает окно оплаты', async ({ page, db }) => {
  db.pay = { tron_address: TRON, evm_address: null, enabled: true }
  await fakeSupabase(page, db)
  await page.goto('plans?pay=pro')
  const dlg = page.locator('[data-pay-dialog]')
  await expect(dlg.getByRole('heading', { name: 'Оплата Pro' })).toBeVisible()
  // EVM-адреса нет — только TRON
  await expect(dlg.locator('[data-pay-method]')).toHaveCount(1)
  await dlg.getByRole('button', { name: 'Показать, куда платить' }).click()
  await expect(dlg.locator('[data-pay-amount]')).toContainText('10.0047 USDT')
  await expect(dlg.locator('[data-pay-address]')).toHaveText(TRON)
})

test('настройки → «Тариф»: кнопки оплаты и история оплат', async ({ page, db }) => {
  db.pay = { tron_address: TRON, evm_address: EVM, enabled: true }
  db.usage = { plan: 'pro_plus', trades_created: 3, trade_limit: null }
  db.invoices = [{ id: 'old', plan: 'pro_plus', period: 'month', network: 'tron', token: 'USDT', amount: '15.004700', address: TRON, status: 'paid', created_at: '2026-11-01T10:00:00Z', expires_at: '2026-11-01T11:00:00Z', paid_at: '2026-11-01T10:05:00Z', tx_hash: 't', paid_until: '2026-12-01T10:05:00Z' }]
  await fakeSupabase(page, db)
  await page.goto('settings#plan')
  const box = page.locator('[data-pay-box]')
  await expect(box.locator('[data-pay-history]')).toContainText('Pro Plus · 1 месяц · 15.0047 USDT')
  await box.getByRole('button', { name: 'Оплатить Pro', exact: true }).click()
  await expect(page.locator('[data-pay-dialog]').getByRole('heading', { name: 'Оплата Pro' })).toBeVisible()
})

test('гость демо не видит оплату', async ({ page, db }) => {
  db.guest = true
  db.pay = { tron_address: TRON, evm_address: EVM, enabled: true }
  await fakeSupabase(page, db)
  await page.goto('plans')
  await expect(page.getByRole('heading', { name: 'Тарифы' })).toBeVisible()
  await expect(page.locator('[data-pay-row]')).toHaveCount(0)
})

test('админка: кривой адрес не сохраняется; сохранил кошельки; перевод без счёта — привязать к счёту', async ({ page, db }) => {
  db.isAdmin = true
  db.adminUsers = []
  db.pay = { tron_address: null, evm_address: null, enabled: false }
  db.invoices = [{ id: 'inv-9', email: 'buyer@example.com', plan: 'pro_plus', period: 'month', network: 'tron', token: 'USDT', amount: '15.004700', address: TRON, status: 'pending', created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 3600_000).toISOString(), paid_at: null, tx_hash: null, paid_until: null }]
  db.orphans = [{ id: 'tr-1', network: 'tron', token: 'USDT', tx_hash: 'abc123', from_addr: 'Tx', amount: '15.000000', seen_at: new Date().toISOString() }]
  await fakeSupabase(page, db)
  await page.goto('admin')
  const box = page.locator('[data-admin-pay]')
  await box.getByLabel('Адрес TRON (для USDT TRC-20)').fill('not-an-address')
  await expect(box.getByRole('button', { name: 'Сохранить' })).toBeDisabled()
  await box.getByLabel('Адрес TRON (для USDT TRC-20)').fill(TRON)
  await box.getByLabel('Адрес 0x… (BNB Chain и Base)').fill(EVM)
  await box.locator('label').filter({ hasText: 'Оплата включена' }).click()
  await box.getByRole('button', { name: 'Сохранить' }).click()
  await expect(box.getByText('Сохранено')).toBeVisible()
  expect(db.payCalls?.find((c) => c.fn === 'admin_set_payment_settings')?.body).toMatchObject({ p_tron: TRON, p_evm: EVM, p_enabled: true })
  const orphans = page.locator('[data-admin-orphans]')
  await expect(orphans).toContainText('15 USDT')
  await orphans.getByRole('button', { name: 'Привязать' }).click()
  await expect.poll(() => db.payCalls?.find((c) => c.fn === 'admin_attach_transfer')?.body).toMatchObject({ p_transfer: 'tr-1', p_invoice: 'inv-9' })
})
