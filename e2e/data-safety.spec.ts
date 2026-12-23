import { test, expect, fakeSupabase, makeTrade } from './fixtures'

/** Данные сделок не теряются и не врут (аудит 22.12.2026): шесть багов, каждый — своим тестом */
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')

test('сетап, назначенный списком, виден в форме сделки, и «Сохранить» его не стирает', async ({ page, db }) => {
  db.listNames = ['Пробой уровня', 'Ретест']
  // время с секундами, как присылает биржа: поле формы — до минуты, но само по себе это не правка
  db.trades = [makeTrade(1, { symbol: 'ETHUSDT', setup_id: null, entry_at: '2026-09-02T10:00:17+00:00', exit_at: '2026-09-02T14:00:41+00:00' })]
  await fakeSupabase(page, db)
  await page.goto('trades')
  await page.getByRole('link', { name: /ETH/ }).first().click()
  await expect(page.getByRole('combobox', { name: 'Сетап' })).toHaveValue('')
  await page.getByRole('link', { name: 'Назад' }).click()
  await page.getByRole('checkbox', { name: /Выбрать сделку ETHUSDT/ }).check()
  const bar = page.getByRole('region', { name: 'Выбрано: 1' })
  await bar.getByRole('combobox', { name: 'Назначить сетап' }).selectOption({ label: 'Ретест' })
  await bar.getByRole('button', { name: 'Назначить' }).click()
  await expect(page.getByText('Сетап назначен: 1')).toBeVisible()
  await page.getByRole('link', { name: /ETH/ }).first().click()
  await expect(page.getByRole('combobox', { name: 'Сетап' })).toHaveValue('s2')
  // пока форма открыта, сделку поправили в другом месте: отправляем только своё
  db.trades = db.trades.map((t) => ({ ...t, setup_id: 's1' }))
  await page.getByLabel('Заметка').fill('вошёл по плану')
  await page.getByRole('button', { name: 'Сохранить' }).last().click()
  await expect(page).toHaveURL(/\/trades$/)
  expect(db.tradeWrites!.at(-1)).toMatchObject({ method: 'PATCH', body: { note: 'вошёл по плану' } })
  expect(Object.keys(db.tradeWrites!.at(-1)!.body as object)).toEqual(['note'])
  expect(db.trades[0]).toMatchObject({ setup_id: 's1', note: 'вошёл по плану' })
})

test('удалённая сделка с биржи не возвращается при следующей синхронизации', async ({ page, db }) => {
  db.usage = { plan: 'pro_plus', trades_created: 3, trade_limit: null }
  const hourAgo = new Date(Date.now() - 3_600_000).toISOString()
  db.connections = [{ id: 'c1', exchange: 'bybit', label: null, api_key: 'AbCdEf123456', last_sync_at: hourAgo, cursor_at: hourAgo, last_error: null, key_expires_at: null, created_at: hourAgo }]
  // ту же сделку (o:bb-1) биржа отдаёт каждый раз — fixtures.ts
  db.trades = [makeTrade(1, { symbol: 'ETHUSDT', side: 'short', source: 'api', external_id: 'o:bb-1', entry_at: hourAgo, exit_at: hourAgo, pnl: 98 })]
  await page.clock.install()
  await fakeSupabase(page, db)
  await page.goto(`trades/${id(1)}`)
  await page.getByRole('button', { name: 'Удалить' }).click()
  const dialog = page.getByRole('dialog', { name: /Удалить сделку/ })
  await expect(dialog).toContainText('больше не загрузится сама')
  await dialog.getByRole('button', { name: 'Удалить' }).click()
  await expect(page).toHaveURL(/\/trades$/)
  // 10 секунд её ещё можно вернуть (undo-delete.spec.ts), потом — удаление из базы
  await page.clock.fastForward(10_500)
  await expect.poll(() => db.deletedTrades?.length).toBe(1)
  // сайт открыли через час — синхронизация идёт сама
  Object.assign(db.connections[0], { last_sync_at: hourAgo, cursor_at: hourAgo })
  const syncs = () => db.connCalls?.filter((c) => c.fn === 'touch_exchange_connection').length ?? 0
  const before = syncs()
  await page.reload()
  await expect.poll(syncs, { timeout: 20_000 }).toBeGreaterThan(before)
  expect(db.connCalls!.filter((c) => c.fn === 'touch_exchange_connection').at(-1)!.body.p_error).toBeNull()
  expect(db.trades).toEqual([])
})

test('декабрь один и тот же: «Статистика», календарь, список и «Открыть в списке» считают по дате закрытия', async ({ page, db }) => {
  await page.clock.setFixedTime(new Date('2026-12-20T10:00:00Z'))
  db.usage.plan = 'pro'
  db.trades = [
    makeTrade(1, { symbol: 'AAAUSDT', entry_at: '2026-11-28T10:00:00Z', exit_at: '2026-12-02T10:00:00Z', pnl: 500 }), // открыта в ноябре, закрыта в декабре
    makeTrade(2, { symbol: 'BBBUSDT', entry_at: '2026-12-02T09:00:00Z', exit_at: '2026-12-02T11:00:00Z', pnl: 100 }),
    makeTrade(3, { symbol: 'CCCUSDT', entry_at: '2026-12-02T09:00:00Z', exit_at: '2026-12-05T11:00:00Z', pnl: 30 }),
    makeTrade(4, { symbol: 'DDDUSDT', entry_at: '2026-07-01T09:00:00Z', exit_at: '2026-12-06T11:00:00Z', pnl: 7 }), // держал полгода — раньше выпадала из календаря
    makeTrade(5, { symbol: 'EEEUSDT', entry_at: '2026-11-02T09:00:00Z', exit_at: '2026-11-03T11:00:00Z', pnl: 1000 }),
  ]
  await fakeSupabase(page, db)
  await page.goto('dashboard')
  await page.getByRole('radio', { name: 'Месяц' }).click()
  await expect(page.locator('main')).toContainText(/\+637,00\s\$/)
  await page.goto('calendar?day=2026-12-02')
  await expect(page.locator('[data-day-total]')).toHaveText(/\+600,00\s\$/)
  await expect(page.locator('[data-shot="calendar"]')).toContainText(/\+637,00\s\$/)
  await page.getByRole('link', { name: /Открыть в списке сделок/ }).click()
  await expect(page.getByText('Сделок: 2')).toBeVisible()
  for (const [name, n] of [['AAA', 1], ['BBB', 1], ['CCC', 0]] as const) await expect(page.locator('[data-coin-chip]').filter({ hasText: name })).toHaveCount(n)
})

test('дневной лимит убытка видит сделку, открытую неделю назад и закрытую сегодня', async ({ page, db }) => {
  await page.clock.setFixedTime(new Date('2026-12-20T10:00:00Z'))
  db.trading = { risk_unit: 'usd', daily_loss_limit: 150 }
  db.trades = [makeTrade(1, { entry_at: '2026-12-13T10:00:00Z', exit_at: '2026-12-20T09:00:00Z', pnl: -200 })]
  await fakeSupabase(page, db)
  await page.goto('dashboard')
  await expect(page.locator('[data-loss-limit]')).toContainText('−200,00 $')
})

test('скриншот не загрузился: сделка сохранена, об этом сказано, «Сохранить» ещё раз дописывает её', async ({ page, db }) => {
  // последняя сделка по лимиту Basic: повтор не должен упереться и в лимит
  db.usage = { plan: 'free', trades_created: 49, trade_limit: 50 }
  db.storageFails = true
  await fakeSupabase(page, db)
  await page.goto('trades/new')
  await page.getByLabel('Пара').fill('btcusdt')
  await page.getByLabel('Цена входа').fill('100')
  await page.getByLabel('Цена выхода').fill('110')
  await page.getByLabel(/Размер/).first().fill('1000')
  await page.locator('input[type=file]').setInputFiles({ name: 'chart.png', mimeType: 'image/png', buffer: PNG })
  await expect(page.getByText('новый')).toBeVisible()
  await page.getByRole('button', { name: 'Сохранить' }).last().click()
  await expect(page.getByText('Сделка сохранена, но скриншот не загрузился')).toBeVisible()
  expect(db.trades).toHaveLength(1)
  db.usage.trades_created = 50
  db.storageFails = false
  await page.getByRole('button', { name: 'Сохранить' }).last().click()
  await expect(page).toHaveURL(/\/trades$/)
  await expect(page.getByText('Сделок: 1')).toBeVisible()
  expect(db.trades).toHaveLength(1)
  expect(db.inserted.filter((x) => x.table === '/rest/v1/trade_screenshots')).toHaveLength(1)
})

test('массовые действия трогают только сделки, которые показывает фильтр', async ({ page, db }) => {
  db.trades = [0, 1, 2, 3, 4, 5].map((i) => makeTrade(i)) // чётные — Long, нечётные — Short
  await page.clock.install()
  await fakeSupabase(page, db)
  await page.goto('trades')
  const boxes = page.getByRole('checkbox', { name: /Выбрать сделку/ })
  await expect(boxes).toHaveCount(6)
  for (const box of await boxes.all()) await box.check()
  await expect(page.getByRole('region', { name: 'Выбрано: 6' })).toBeVisible()
  await page.getByRole('toolbar').getByRole('button', { name: 'Long' }).click()
  const bar = page.getByRole('region', { name: 'Выбрано: 3' })
  await bar.getByRole('button', { name: 'Удалить' }).click()
  await page.getByRole('dialog', { name: 'Удалить сделки?' }).getByRole('button', { name: 'Удалить 3' }).click()
  await expect(page.getByText('Удалено 3 сделки')).toBeVisible()
  await page.clock.fastForward(10_500)
  await expect.poll(() => db.trades.map((t) => t.side)).toEqual(['short', 'short', 'short'])
})

test('браузер продлил вход (раз в час) — страница не собирается заново, недописанная сделка на месте', async ({ page, db }) => {
  db.sessionTtl = 60
  await fakeSupabase(page, db)
  const refreshed = () => (db.authCalls ?? []).filter((c) => c.path === '/auth/v1/token').length
  await page.goto('trades/new')
  await page.getByLabel('Заметка').fill('ещё пишу')
  await page.getByLabel('Заметка').evaluate((el) => el.setAttribute('data-same', ''))
  const before = refreshed()
  // вернулся на вкладку — Supabase проверяет вход и продлевает его; новый токен — каждую секунду другой
  for (let i = 0; i < 3; i++) {
    await page.waitForTimeout(1100)
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange', { bubbles: true })))
  }
  await expect.poll(refreshed).toBeGreaterThan(before)
  await expect(page.locator('[data-same]')).toHaveValue('ещё пишу')
})
