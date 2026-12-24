// Страница не едет вбок (аудит 04.12.2026, этап 2): на 320…1920px ширина документа не больше окна —
// «Биржи», «Портфель» с длинной меткой источника, «Настройки → Списки» с названием из 50 символов, окно «Купить», главная.
import type { Page } from '@playwright/test'
import { test, expect, fakeSupabase, makeTrade } from './fixtures'

const WIDTHS = [320, 360, 390, 768, 1024, 1280, 1440, 1920]
const fits = async (page: Page, what: string) => {
  const [doc, win] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth])
  expect(doc, `${what}: ширина страницы ${doc} при окне ${win}`).toBeLessThanOrEqual(win)
}

test.describe('страница не шире окна', () => {
  test.skip(({ isMobile }) => isMobile, 'ширины задаём сами — один проект')

  test('«Биржи» с подключением и сделками', async ({ page, db }) => {
    db.usage = { plan: 'pro_plus', trades_created: 3, trade_limit: null }
    db.trades = Array.from({ length: 30 }, (_, i) => makeTrade(i, { pnl: 4854.66 + i }))
    db.connections = [
      { id: 'c1', exchange: 'bybit', label: 'Основной', api_key: 'AbCdEf123456', last_sync_at: new Date().toISOString(), cursor_at: null, last_error: null, key_expires_at: null, created_at: '2026-11-01T10:00:00Z' },
    ]
    await fakeSupabase(page, db)
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto('import')
      await expect(page.locator('[data-brain-stats]')).toBeVisible()
      await fits(page, `Биржи ${width}`)
      // до 1024px — одна колонка: итоги под мозгом, целиком в окне
      const box = (await page.locator('[data-brain-stats]').boundingBox())!
      expect(box.x + box.width, `итоги ${width}`).toBeLessThanOrEqual(width)
    }
  })

  test('«Портфель» с длинной меткой источника', async ({ page, db }) => {
    db.usage = { plan: 'pro', trades_created: 0, trade_limit: null }
    db.costs = [{ symbol: 'BTC', avg_price: 71000 }]
    db.coins = [{ id: 'bitcoin', symbol: 'BTC', name: 'Bitcoin', rank: 1, price: 100000, change_24h: 2, change_7d: 3, spark: [1, 2, 3], icon: null }]
    db.connections = [
      { id: 'c1', exchange: 'bybit', label: 'Очень длинная метка основного счёта на бирже', api_key: 'AbCdEf123456', last_sync_at: new Date().toISOString(), cursor_at: null, last_error: null, key_expires_at: null, created_at: '2026-11-01T10:00:00Z' },
    ]
    db.holdings = [
      { id: 'h1', connection_id: 'c1', account: 'spot', symbol: 'BTC', amount: 0.1, value_usd: null, note: null, updated_at: new Date().toISOString() },
      { id: 'm1', connection_id: null, account: 'manual', symbol: 'BTC', amount: 0.2, value_usd: null, note: null, updated_at: new Date().toISOString() },
    ]
    await fakeSupabase(page, db)
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto('portfolio')
      await expect(page.locator('[data-sources]')).toBeVisible()
      await fits(page, `Портфель ${width}`)
      // скрытые подписи для дикторов остаются внутри прокрутки таблицы (аудит 23.12.2026: на 1024px страница ехала вбок)
      // «Добавить монету» — в окне
      const add = (await page.getByRole('button', { name: 'Добавить монету' }).boundingBox())!
      expect(add.x).toBeGreaterThanOrEqual(0)
      expect(add.x + add.width).toBeLessThanOrEqual(width)
    }
  })

  test('«Настройки → Списки» с названием из 50 символов', async ({ page, db }) => {
    db.listNames = ['Очень длинное название сетапа из пятидесяти буквы', 'Отбой']
    await fakeSupabase(page, db)
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto('settings#lists')
      await page.reload() // тот же адрес с # — без перезагрузки, плашки прошлой ширины остались бы открыты
      await expect(page.locator('[data-lists]')).toBeVisible()
      await fits(page, `Списки ${width}`)
      // плашка в правке и новая — тоже
      for (const kind of ['setups', 'mistake_tags']) await page.locator(`[data-tag-chips="${kind}"] [data-tag="s1"]`).click()
      await page.locator('[data-tag-chips="emotions"] [data-tag="new"]').click()
      await expect(page.locator('[data-tag-edit]')).toHaveCount(3)
      await fits(page, `Списки, правка ${width}`)
    }
  })

  test('окно «Купить» и главная', async ({ page, db }) => {
    db.pay = { tron_address: 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE', evm_address: '0x1111111111111111111111111111111111111111', enabled: true }
    await fakeSupabase(page, db)
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto('plans')
      await page.locator('[data-plan="pro_plus"]').getByRole('button', { name: 'Купить' }).click()
      const dlg = page.getByRole('dialog', { name: 'Оформление подписки' })
      await expect(dlg.locator('[data-periods]')).toBeVisible()
      // переключатель срока — внутри окна
      const [d, s] = [(await dlg.boundingBox())!, (await dlg.locator('[data-periods]').boundingBox())!]
      expect(s.x, `срок ${width}`).toBeGreaterThanOrEqual(d.x)
      expect(s.x + s.width, `срок ${width}`).toBeLessThanOrEqual(d.x + d.width + 0.5)
      await fits(page, `Купить ${width}`)
    }
  })

  test('главная', async ({ page, db }) => {
    await fakeSupabase(page, db, { signedIn: false })
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto('')
      await expect(page.locator('[data-periods]')).toBeAttached()
      await fits(page, `главная ${width}`)
      if (width >= 768) {
        // пункты шапки — в одну строку (с 1024px это пилюли капсулы высотой 32px; перенос дал бы больше 50px)
        for (const a of await page.locator('header nav a:visible').all()) expect((await a.boundingBox())!.height, `шапка ${width}`).toBeLessThan(40)
      }
    }
  })
})

test.describe('обрезки и наезды (аудит 04.12.2026, этап 2)', () => {
  test.skip(({ isMobile }) => isMobile, 'ширины задаём сами — один проект')

  test('строка «за 12 месяцев · экономия» не обрезана на 768–927px', async ({ page, db }) => {
    await fakeSupabase(page, db, { signedIn: false })
    for (const width of [768, 800, 900, 927, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto('')
      for (const line of await page.locator('[data-period-line]').all()) {
        const [sw, cw] = await line.evaluate((el) => [el.scrollWidth, el.clientWidth])
        expect(sw, `строка срока ${width}`).toBeLessThanOrEqual(cw + 1)
      }
    }
  })

  // аудит 23.12.2026: на 768px «Поддержка» лежала поверх «Войти», «Вопросы» — под EN | RU
  for (const lang of ['ru', 'en'] as const) {
    test.describe(lang, () => {
      test.use({ lang })
      test('главная: пункты шапки не заезжают друг на друга, «/ мес» не лежит на цене', async ({ page, db }) => {
        await fakeSupabase(page, db, { signedIn: false })
        for (const width of [440, 640, 768, 900, 1023, 1024, 1280]) {
          await page.setViewportSize({ width, height: 900 })
          await page.goto('')
          await expect(page.locator('[data-price]').first()).toBeAttached()
          const hits = await page.evaluate(() => {
            const items = [...document.querySelectorAll('header a, header button')].filter((e) => e.getClientRects().length && !e.parentElement!.closest('a, button'))
            const r = items.map((e) => ({ name: e.textContent!.trim(), b: e.getBoundingClientRect() }))
            return r.flatMap((x, i) => r.slice(i + 1).filter((y) => Math.min(x.b.right, y.b.right) - Math.max(x.b.left, y.b.left) > 1 && Math.min(x.b.bottom, y.b.bottom) - Math.max(x.b.top, y.b.top) > 1).map((y) => `${x.name} / ${y.name}`))
          })
          expect(hits, `шапка ${width}`).toEqual([])
          for (const price of await page.locator('[data-price]').all()) {
            const [num, unit] = [(await price.locator('> *').first().boundingBox())!, (await price.locator('> *').last().boundingBox())!]
            // рядом или строкой ниже (длинное «Бесплатно»), но не поверх
            expect(unit.x >= num.x + num.width - 1 || unit.y >= num.y + num.height - 1, `цена ${width}`).toBe(true)
          }
        }
      })
    })
  }

  test('нижнее меню на 390px: у открытого пункта подпись целиком; у меню есть название', async ({ page, db }) => {
    await fakeSupabase(page, db)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('dashboard')
    const nav = page.getByRole('navigation', { name: 'Главное меню' }).and(page.locator('[data-phone-nav]'))
    const label = nav.getByRole('link', { name: 'Статистика' }).locator('span[aria-hidden]').last()
    await expect(label).toHaveText('Статистика')
    const [sw, cw] = await label.evaluate((el) => [el.scrollWidth, el.clientWidth])
    expect(sw).toBeLessThanOrEqual(cw)
  })

  test('шапка админа на 1280–1300px: капсула меню не закрывает пилюлю тарифа', async ({ page, db }) => {
    db.isAdmin = true
    db.usage = { plan: 'pro_plus', trades_created: 0, trade_limit: null }
    await fakeSupabase(page, db)
    for (const width of [1280, 1300, 1440, 1536, 1920]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto('dashboard')
      await expect(page.locator('[data-shot="nav-capsule"]').getByRole('link', { name: 'Админка' })).toBeVisible()
      const pill = (await page.getByRole('button', { name: /^Тариф/ }).first().boundingBox())!
      const capsule = (await page.locator('[data-shot="nav-capsule"]').boundingBox())!
      expect(pill.x + pill.width, `тариф и меню ${width}`).toBeLessThanOrEqual(capsule.x)
    }
  })

  test('панель массовых действий — по центру, список под ней не прячется', async ({ page, db }) => {
    db.trades = Array.from({ length: 6 }, (_, i) => makeTrade(i))
    await fakeSupabase(page, db)
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('trades')
    await page.getByRole('checkbox', { name: /Выбрать сделку/ }).first().check()
    const bar = (await page.locator('[data-shot="bulk-bar"]').boundingBox())!
    expect(Math.abs(bar.x + bar.width / 2 - 720), 'панель по центру').toBeLessThan(2)
  })

  test('«Портфель» с 40 монетами и длинными названиями: страница не шире экрана, тикер не обрезан; кольцо по ссылке — «Другое» целиком', async ({ page, db }) => {
    db.usage = { plan: 'pro', trades_created: 0, trade_limit: null }
    db.coins = Array.from({ length: 40 }, (_, i) => ({ id: `c${i}`, symbol: `COIN${i}`, name: `Очень длинное название монеты ${i}`, rank: i + 1, price: 100 - i * 2, change_24h: 1, change_7d: 0, spark: null, icon: null }))
    db.holdings = db.coins.map((c, i) => ({ id: `m${i}`, connection_id: null, account: 'manual', symbol: c.symbol, amount: 1, value_usd: null, note: null, updated_at: new Date().toISOString() }))
    await fakeSupabase(page, db)
    for (const width of [390, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto('portfolio')
      const row = page.locator('[data-coin="COIN10"]')
      await expect(row).toBeVisible()
      const [sw, cw] = await row.locator('b').first().evaluate((n) => [n.scrollWidth, n.clientWidth])
      expect(sw, `тикер ${width}`).toBeLessThanOrEqual(cw)
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `ширина ${width}`).toBeLessThanOrEqual(width)
    }
    // большое кольцо с «Другим» осталось на странице «Поделиться» (/p/…)
    const total = db.coins.reduce((a, c) => a + (c.price as number), 0)
    db.share = { token: 'cd'.repeat(16), show_amounts: true }
    db.shared = { show_amounts: true, total, history: [], coins: db.coins.map((c) => ({ symbol: c.symbol, name: c.name, share: (c.price as number) / total, value: c.price, change_24h: 1 })) }
    for (const width of [390, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(`p/${'cd'.repeat(16)}`)
      const other = page.locator('[data-alloc-other]')
      await expect(other).toBeVisible()
      for (const el of [other.locator('b').first(), other.locator('[data-other-count]')]) {
        const [sw, cw] = await el.evaluate((n) => [n.scrollWidth, n.clientWidth])
        expect(sw, `«Другое» ${width}`).toBeLessThanOrEqual(cw)
      }
      await other.click()
      const tick = page.locator('[data-alloc-other-list] li b').first()
      const [sw, cw] = await tick.evaluate((n) => [n.scrollWidth, n.clientWidth])
      expect(sw, `тикер ${width}`).toBeLessThanOrEqual(cw)
    }
  })
})

// Аудит 23.12.2026: пока грузился список подключений, вместо «Мозга» была одна строка — потом сетка бирж уезжала вниз на полэкрана из-под мыши
test('«Биржи»: при загрузке сетка бирж не прыгает', async ({ page, db }) => {
  test.skip(test.info().project.name !== 'desktop', 'раскладка широкого экрана')
  await page.addInitScript(() => {
    const w = window as unknown as { shift: number }
    w.shift = 0
    new PerformanceObserver((l) => l.getEntries().forEach((e) => (w.shift += (e as unknown as { value: number }).value))).observe({ type: 'layout-shift', buffered: true })
  })
  await page.setViewportSize({ width: 1440, height: 900 })
  await fakeSupabase(page, db)
  await page.goto('import')
  await expect(page.locator('[data-linked-orbit]')).toBeVisible()
  await expect(page.locator('[data-brain-ready]')).toBeAttached({ timeout: 15_000 })
  expect(await page.evaluate(() => (window as unknown as { shift: number }).shift)).toBeLessThan(0.1)
})
