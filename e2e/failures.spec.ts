/**
 * Когда что-то не загрузилось (аудит 22.12.2026):
 *  - сайт обновили, а вкладка осталась открытой — она один раз перезагружается сама, без белого экрана;
 *  - нет связи — понятная страница ошибки, меню на месте;
 *  - база не ответила — «Не удалось загрузить данные» и «Повторить», а не «сделок нет», «0,00 $» или «сделка удалена»;
 *  - действие не сохранилось — причина видна рядом.
 */
import type { Page } from '@playwright/test'
import { test, expect, fakeSupabase, makeTrade, type FakeDb } from './fixtures'

const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`
const FAIL = 'Не удалось загрузить данные.'

/** Запросы, которые «падают», пока не вызвали restore() */
async function breakApi(page: Page, match: (path: string, method: string) => boolean) {
  let broken = true
  await page.route('https://fake.supabase.test/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (broken && match(path, route.request().method())) return route.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"upstream error"}' })
    return route.fallback()
  })
  return () => {
    broken = false
  }
}

function portfolio(db: FakeDb) {
  db.usage = { plan: 'pro_plus', trades_created: 3, trade_limit: null }
  db.coins = [
    { id: 'bitcoin', symbol: 'BTC', name: 'Bitcoin', rank: 1, price: 100000, change_24h: 2, change_7d: 3, spark: null, icon: null },
    { id: 'ethereum', symbol: 'ETH', name: 'Ethereum', rank: 2, price: 3000, change_24h: 1, change_7d: 3, spark: null, icon: null },
  ]
  db.holdings = [
    { id: 'h1', connection_id: null, account: 'manual', symbol: 'BTC', amount: 0.5, value_usd: null, note: null, updated_at: new Date().toISOString() },
    { id: 'h2', connection_id: null, account: 'manual', symbol: 'ETH', amount: 1, value_usd: null, note: null, updated_at: new Date().toISOString() },
  ]
}

test.describe('страница не загрузилась', () => {
  test('сайт обновили, вкладка старая: переход перезагружает её один раз и открывает страницу', async ({ page, db }) => {
    db.trades = [makeTrade(1)]
    await fakeSupabase(page, db)
    await page.goto('calendar')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    // новая сборка: файлов старых страниц на сервере нет, а index.html ссылается на другой главный файл
    let deployed = true
    let reloads = 0
    await page.route('**/CryptoJournal-Analys/**', async (route) => {
      const req = route.request()
      if (req.resourceType() === 'document') {
        reloads++
        deployed = false
        return route.fallback()
      }
      if (!deployed) return route.fallback()
      if (/\/assets\/TradesPage-/.test(req.url())) return route.fulfill({ status: 404, body: '' })
      if (new URL(req.url()).pathname.endsWith('/CryptoJournal-Analys/')) return route.fulfill({ contentType: 'text/html', body: '<script type="module" src="/CryptoJournal-Analys/assets/index-new.js"></script>' })
      return route.fallback()
    })
    await page.getByRole('link', { name: 'Сделки' }).first().click()
    await expect(page.getByRole('heading', { level: 1, name: 'Сделки' })).toBeVisible()
    await expect(page).toHaveURL(/\/trades$/)
    expect(reloads).toBe(1)
    await expect(page.locator('[data-page-error]')).toHaveCount(0)
  })

  test('нет связи: понятная страница вместо белого экрана, меню на месте, другие страницы открываются', async ({ page, db }) => {
    db.trades = [makeTrade(1)]
    await fakeSupabase(page, db)
    await page.goto('calendar')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    let documents = 0
    page.on('request', (r) => r.resourceType() === 'document' && documents++)
    await page.route(/\/assets\/TradesPage-/, (route) => route.abort('internetdisconnected'))
    await page.getByRole('link', { name: 'Сделки' }).first().click()
    const box = page.locator('[data-page-error]')
    await expect(box.getByRole('heading', { name: 'Страница не открылась' })).toBeVisible()
    await expect(box).toContainText('ваши записи не пропали')
    await expect(page.getByText('Unexpected Application Error')).toHaveCount(0)
    expect(documents).toBe(0)
    // меню осталось: уйти можно без перезагрузки
    await page.getByRole('link', { name: 'Календарь' }).first().click()
    await expect(page.locator('[data-shot="calendar"]')).toBeVisible()
    await expect(box).toHaveCount(0)
  })

  test('не загрузился только график: страница работает, на месте графика — строка', async ({ page, db }) => {
    db.trades = Array.from({ length: 12 }, (_, i) => makeTrade(i + 1))
    await fakeSupabase(page, db)
    await page.route(/\/assets\/charts-/, (route) => route.abort())
    await page.goto('dashboard')
    await expect(page.locator('[data-part-failed]').first()).toContainText('Не загрузилось')
    await expect(page.locator('[data-shot="recent"]')).toBeVisible()
    await expect(page.locator('[data-page-error]')).toHaveCount(0)
  })
})

test.describe('база не ответила', () => {
  for (const [path, wrong] of [
    ['dashboard', /сделок (за этот период )?нет/i],
    ['trades', /сделок (пока |за этот период )?нет/i],
    ['analysis', /сделок (за этот период )?нет/i],
    ['calendar', /0 сделок|сделок нет/i],
  ] as const) {
    test(`${path}: ошибка с «Повторить», а не «сделок нет»`, async ({ page, db }) => {
      db.trades = [makeTrade(1, { entry_at: new Date().toISOString(), exit_at: new Date().toISOString() })]
      await fakeSupabase(page, db)
      const restore = await breakApi(page, (p) => p === '/rest/v1/trades')
      await page.goto(path)
      const error = page.locator('main [data-load-error]')
      await expect(error).toContainText(FAIL)
      await expect(error).toHaveCount(1)
      await expect(page.locator('main').getByText(wrong)).toHaveCount(0)
      restore()
      await error.getByRole('button', { name: 'Повторить' }).click()
      await expect(error).toHaveCount(0)
      await expect(page.locator('main').getByText('BTC').or(page.locator('main').getByText('ETH')).first()).toBeVisible()
    })
  }

  test('сделка: не «удалена», а не загрузилась', async ({ page, db }) => {
    db.trades = [makeTrade(1, { symbol: 'ETHUSDT' })]
    await fakeSupabase(page, db)
    const restore = await breakApi(page, (p) => p === '/rest/v1/trades')
    await page.goto(`trades/${id(1)}`)
    await expect(page.locator('main [data-load-error]')).toContainText(FAIL)
    await expect(page.getByText(/не найдена/)).toHaveCount(0)
    restore()
    await page.getByRole('button', { name: 'Повторить' }).click()
    await expect(page.locator('h1 [data-coin-chip]')).toContainText('ETH')
  })

  test('портфель: не «0,00 $»; не загрузилась только часть — цифры есть и сказано, что неполные', async ({ page, db }) => {
    portfolio(db)
    await fakeSupabase(page, db)
    const restore = await breakApi(page, (p) => p === '/rest/v1/holdings')
    await page.goto('portfolio')
    await expect(page.locator('main [data-load-error]')).toContainText(FAIL)
    await expect(page.locator('[data-hero]')).toHaveCount(0)
    restore()
    await page.getByRole('button', { name: 'Повторить' }).click()
    await expect(page.locator('[data-hero]')).toHaveText('53 000,00 $')
    await breakApi(page, (p) => p === '/rest/v1/asset_costs')
    await page.reload()
    await expect(page.locator('[data-hero]')).toHaveText('53 000,00 $')
    await expect(page.locator('main [data-load-error]')).toContainText('Часть данных не загрузилась')
  })

  test('«Настройки → Торговля»: не вечная «Загрузка…»', async ({ page, db }) => {
    await fakeSupabase(page, db)
    const restore = await breakApi(page, (p) => p === '/rest/v1/profiles')
    await page.goto('settings')
    await expect(page.locator('main [data-load-error]')).toContainText(FAIL)
    restore()
    await page.getByRole('button', { name: 'Повторить' }).click()
    await expect(page.locator('[data-cash-flows]')).toBeVisible()
  })

  test('заметка дня не загрузилась — писать нельзя, иначе сохранение затёрло бы её', async ({ page, db }) => {
    await page.clock.setFixedTime(new Date('2026-12-20T10:00:00Z'))
    db.usage = { plan: 'pro_plus', trades_created: 3, trade_limit: null }
    db.dayNotes = { '2026-12-10': 'важный вывод' }
    await fakeSupabase(page, db)
    const restore = await breakApi(page, (p) => p === '/rest/v1/day_notes')
    await page.goto('calendar?day=2026-12-10')
    const note = page.getByLabel('Заметка дня')
    await expect(page.locator('dialog [data-load-error]')).toContainText(FAIL)
    await expect(note).toBeDisabled()
    restore()
    await page.locator('dialog [data-load-error]').getByRole('button', { name: 'Повторить' }).click()
    await expect(note).toHaveValue('важный вывод')
    await expect(note).toBeEnabled()
  })

  test('портфель по ссылке: нет ответа — не «ссылку выключили»', async ({ page, db }) => {
    await fakeSupabase(page, db, { signedIn: false })
    await breakApi(page, (p) => p.endsWith('/rpc/shared_portfolio'))
    await page.goto(`p/${'a'.repeat(32)}`)
    await expect(page.locator('[data-load-error]')).toContainText(FAIL)
    await expect(page.locator('[data-shared-missing]')).toHaveCount(0)
  })
})

test.describe('действие не сохранилось', () => {
  test.skip(({ isMobile }) => isMobile, 'одинаковый код, проверяем на компьютере')

  test('портфель: средняя цена и удаление монеты — причина видна, введённое на месте', async ({ page, db }) => {
    portfolio(db)
    await fakeSupabase(page, db)
    const restore = await breakApi(page, (p, m) => m !== 'GET' && (p === '/rest/v1/asset_costs' || p === '/rest/v1/holdings'))
    await page.goto('portfolio')
    const row = page.locator('[data-portfolio-table] [data-coin="BTC"]')
    await row.getByRole('button', { name: /Средняя цена|указать/i }).first().click()
    const input = row.getByRole('textbox')
    await input.fill('80000')
    await row.getByRole('button', { name: 'Сохранить' }).click()
    await expect(row.getByRole('alert')).toContainText('Не удалось сохранить')
    await expect(input).toHaveValue('80000')
    await input.press('Escape')
    await row.hover()
    await row.getByRole('button', { name: /Убрать|Удалить/ }).last().click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: /Убрать|Удалить/ }).click()
    await expect(dialog.getByRole('alert')).toContainText('Не удалось сохранить')
    restore()
    await dialog.getByRole('button', { name: /Убрать|Удалить/ }).click()
    await expect(row).toHaveCount(0)
  })

  test('пополнение не удалилось — сказано под списком', async ({ page, db }) => {
    db.cashFlows = [{ id: 'f1', at: '2026-10-01T00:00:00Z', amount: 1000, note: '' }]
    await fakeSupabase(page, db)
    await breakApi(page, (p, m) => p === '/rest/v1/cash_flows' && m === 'DELETE')
    await page.goto('settings')
    const box = page.locator('[data-cash-flows]')
    await box.locator('[data-flow]').hover()
    await box.locator('[data-flow]').getByRole('button', { name: 'Удалить' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Удалить' }).click()
    await expect(box.getByRole('alert')).toContainText('Не удалось сохранить')
    await expect(box.locator('[data-flow]')).toHaveCount(1)
  })

  test('свой сетап не добавился — поле открыто, причина под ним', async ({ page, db }) => {
    await fakeSupabase(page, db)
    await breakApi(page, (p, m) => p === '/rest/v1/setups' && m === 'POST')
    await page.goto('trades/new')
    await page.getByRole('combobox', { name: 'Сетап' }).selectOption({ label: '+ Добавить свой…' })
    const input = page.getByRole('textbox', { name: /Сетап/ })
    await input.fill('Ложный пробой')
    await input.press('Enter')
    await expect(page.getByRole('alert').filter({ hasText: 'Не удалось сохранить' })).toBeVisible()
    await expect(input).toHaveValue('Ложный пробой')
  })

  test('админка: перевод не привязался — причина у перевода; кошельки не загрузились — сохранить нельзя', async ({ page, db }) => {
    db.isAdmin = true
    db.pay = { tron_address: 'TJRabPrwbZy45sbavfcjinPJC18kjpRTv8', evm_address: null, enabled: true }
    db.invoices = [{ id: 'inv-9', user_id: 'u', email: 'a@test', plan: 'pro', months: 1, network: 'tron', token: 'USDT', amount: '12.004700', status: 'pending', created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 3_600_000).toISOString(), paid_at: null }]
    db.orphans = [{ id: 'tr-1', network: 'tron', token: 'USDT', tx_hash: 'abc123', from_addr: 'Tx', amount: '12.000000', seen_at: new Date().toISOString() }]
    await fakeSupabase(page, db)
    await breakApi(page, (p) => p.endsWith('/rpc/admin_attach_transfer') || p === '/rest/v1/payment_settings')
    await page.goto('admin')
    const orphans = page.locator('[data-admin-orphans]')
    await orphans.getByRole('button', { name: 'Привязать' }).click()
    await expect(orphans.getByRole('alert')).toContainText('Не удалось сохранить')
    const box = page.locator('[data-admin-pay] form')
    await expect(box.locator('[data-load-error]')).toContainText(FAIL)
    await expect(box.getByRole('button', { name: 'Сохранить' })).toBeDisabled()
  })
})

test('телефон: опцион в «Последних сделках» не распирает «Статистику»', async ({ page, db }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  db.trades = [
    makeTrade(1, { symbol: 'BTC-25DEC26-100000-C', market_type: 'option', pnl: 1234.56 }),
    ...Array.from({ length: 8 }, (_, i) => makeTrade(i + 2)),
  ].map((t, i) => (i === 0 ? { ...t, entry_at: '2026-09-20T10:00:00Z', exit_at: '2026-09-21T10:00:00Z' } : t))
  await fakeSupabase(page, db)
  await page.goto('dashboard')
  await expect(page.locator('[data-shot="recent"]')).toContainText('25DEC26')
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
})

test('вход, регистрация, сброс пароля и 404 — с основной областью (main) для дикторов', async ({ page, db }) => {
  await fakeSupabase(page, db, { signedIn: false })
  for (const path of ['login', 'register', 'reset-password', 'no-such-page']) {
    await page.goto(path)
    await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible()
  }
})
