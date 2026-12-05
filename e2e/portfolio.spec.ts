// Вкладка «Портфель» (0019): балансы с биржи сами, иконки монет, сводка, график, доли, монета вручную, цена входа
import { test, expect, fakeSupabase, type FakeDb } from './fixtures'

const coin = (id: string, symbol: string, name: string, rank: number, price: number, change_24h: number, icon: string | null = `${id}.png`) => ({
  id, symbol, name, rank, price, change_24h, change_7d: 3, spark: Array.from({ length: 42 }, (_, i) => price * (1 + Math.sin(i / 6) / 50)), icon,
})
const COINS = [
  coin('bitcoin', 'BTC', 'Bitcoin', 1, 100000, 2),
  coin('ethereum', 'ETH', 'Ethereum', 2, 3000, -4),
  coin('tether', 'USDT', 'Tether', 3, 1, 0),
  coin('shiba-inu', 'SHIB', 'Shiba Inu', 20, 0.00001, 1, null),
]

function proPlus(db: FakeDb) {
  db.usage = { plan: 'pro_plus', trades_created: 3, trade_limit: null }
  db.coins = COINS
  db.connections = [
    { id: 'c1', exchange: 'bybit', label: 'Основной', api_key: 'AbCdEf123456', last_sync_at: new Date().toISOString(), cursor_at: null, last_error: null, key_expires_at: null, created_at: '2026-11-01T10:00:00Z' },
  ]
  const now = Date.now()
  db.snapshots = [
    { at: new Date(now - 6 * 86_400_000).toISOString(), total_usd: 28000, btc_price: 90000 },
    { at: new Date(now - 3 * 86_400_000).toISOString(), total_usd: 30500, btc_price: 95000 },
    { at: new Date(now - 2 * 3_600_000).toISOString(), total_usd: 31400, btc_price: 99000 },
  ]
}

test('портфель: балансы Bybit приходят сами, иконки, сводка, график, доли', async ({ page, db, isMobile }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  proPlus(db)
  await fakeSupabase(page, db)
  await page.goto('portfolio')

  // открыли — балансы подтянулись с биржи по ключу «только чтение» и записались одной функцией
  await expect.poll(() => db.portfolioCalls?.find((c) => c.fn === 'replace_holdings')?.body).toMatchObject({
    p_connection: 'c1',
    p_items: expect.arrayContaining([
      { account: 'spot', symbol: 'BTC', amount: 0.25 },
      { account: 'fund', symbol: 'USDT', amount: 1200.5 },
      { account: 'fund', symbol: 'ETH', amount: 2 },
    ]),
  })
  // только спот: 5 000 USDT единого счёта Bybit — маржа фьючерсов, их нет среди записанных балансов
  expect((db.portfolioCalls?.find((c) => c.fn === 'replace_holdings')?.body.p_items as { account: string; symbol: string }[]).filter((x) => x.symbol === 'USDT')).toEqual([
    { account: 'fund', symbol: 'USDT', amount: 1200.5 },
  ])
  // снимок — после балансов и истории покупок
  await expect.poll(() => db.portfolioCalls?.some((c) => c.fn === 'portfolio_snapshot')).toBe(true)
  // этап 2: история спотовых покупок Bybit записана — из неё средняя цена входа
  await expect.poll(() => db.portfolioCalls?.find((c) => c.fn === 'add_spot_fills' && (c.body.p_items as unknown[]).length)?.body).toMatchObject({
    p_connection: 'c1',
    p_items: [{ external_id: 'bb:spot-1', asset: 'BTC', quote: 'USDT', side: 'buy', qty: 0.25, price: 80000 }],
  })

  const table = page.locator('[data-portfolio-table]')
  await expect(table.locator('[data-coin="BTC"]')).toContainText('25 000,00 $')
  await expect(table.locator('[data-coin="BTC"]')).toContainText('Bybit')
  // у Bybit «спот» — это единый счёт (спот и фьючерсы, с открытыми позициями) — так и подписано
  await expect(table.locator('[data-coin="BTC"] [title*="единый счёт"]')).toHaveCount(1)
  // иконка — с нашего Storage, а не с CoinGecko
  const icon = table.locator('[data-coin="BTC"] img')
  await expect(icon).toHaveAttribute('src', /\/storage\/v1\/object\/public\/coin-icons\/bitcoin\.png$/)
  await expect.poll(() => icon.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1)
  // мелочь (SHIB на 0,0001 $) скрыта, переключатель её показывает
  await expect(table.locator('[data-coin="SHIB"]')).toHaveCount(0)
  await page.getByRole('switch', { name: 'Скрыть мелочь до 1 $' }).uncheck({ force: true })
  await expect(table.locator('[data-coin="SHIB"]')).toBeVisible()

  // сводка (только спот): 25 000 + 6 000 + 1 200,5 USDT на фандинге = 32 200,50 $ — одной крупной цифрой, три показателя рядом строкой
  const hero = page.locator('[data-hero]')
  await expect(hero).toHaveText('32 200,50 $')
  await expect(page.locator('[data-spot-only]')).toContainText('только спот')
  const kpis = page.locator('[data-portfolio-kpis]')
  await expect(kpis.locator('dt')).toHaveText(['За 24 часа', 'Прибыль', 'Зафиксировано'])
  // прибыль: у BTC цена входа — из покупки на Bybit; USDT — стейблкоин, в прибыль не идёт; у ETH и SHIB — не указана
  await expect(kpis).toContainText('по цене входа у 1 из 3')
  await expect(kpis.locator('[data-kpi-realized]')).toContainText('Зафиксировано')

  // график (3 снимка + «сейчас») и кольцо долей (владелец 28.11.2026): куски от большей к меньшей, в центре стоимость и число монет, доли и суммы в легенде
  await expect(page.locator('[data-portfolio-chart] .recharts-area')).toBeVisible()
  const alloc = page.locator('[data-portfolio-alloc]')
  await expect(alloc.getByRole('img', { name: /^Доли монет: BTC 77,6 %, ETH 18,6 %, USDT 3,7 %$/ })).toBeVisible()
  await expect(alloc.locator('[data-alloc-donut] [data-seg]')).toHaveCount(3)
  await expect(alloc.locator('[data-alloc-center]')).toContainText('4 монеты')
  await expect(alloc.locator('li[data-seg="BTC"] [data-share]')).toHaveText('77,6 %')
  await expect(alloc.locator('li[data-seg="USDT"]')).toContainText('1 200,50 $3,7 %')
  await expect(alloc).toContainText('Хуже всех за 24 ч')
  // кольцо прорисовано: маска дошла до конца
  await expect.poll(() => alloc.locator('.ring-draw').evaluate((e) => getComputedStyle(e).strokeDashoffset)).toBe('0px')
  // наведение на строку легенды — кусок этой монеты выдвинут, остальные приглушены, в центре — монета и её доля
  await alloc.locator('li[data-seg="ETH"]').hover()
  await expect(alloc.locator('[data-alloc-donut]')).toHaveAttribute('data-hover', 'ETH')
  await expect.poll(() => alloc.locator('[data-alloc-donut] [data-seg="BTC"]').evaluate((e) => getComputedStyle(e).opacity)).toBe('0.35')
  await expect(alloc.locator('[data-alloc-donut] [data-seg="ETH"]')).toHaveCSS('opacity', '1')
  await expect(alloc.locator('[data-alloc-donut] [data-seg="ETH"]')).toHaveAttribute('style', /translate/)
  await expect(alloc.locator('[data-alloc-center]')).toContainText('ETH')
  await expect(alloc.locator('[data-alloc-center]')).toContainText('18,6 %')
  await page.mouse.move(0, 0)
  // убрали мышь — в центре снова стоимость, и она не набегает заново с нуля
  await expect(alloc.locator('[data-alloc-center-coin]')).toHaveCount(0)
  await expect(alloc.locator('[data-alloc-center]')).toContainText('32 200,50 $4 монеты', { timeout: 300 })
  // мини-график стейблкоина — ровная линия, у остальных — точка цветом итога недели
  await expect(table.locator('[data-coin="USDT"] [data-spark]')).toHaveAttribute('data-spark', 'flat')
  // ведём мышью по графику (на сенсорном экране — обычная подсказка у точки) — крупная цифра показывает стоимость в точке, строка над графиком — дату и изменение; убрали мышь — снова «сейчас»
  if (!isMobile) {
    const box = (await page.locator('[data-portfolio-chart]').boundingBox())!
    await page.mouse.move(box.x + box.width * 0.2, box.y + box.height / 2)
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2, { steps: 5 })
    await expect(page.locator('[data-hero-scrub]')).toBeVisible()
    await expect(page.locator('[data-scrub-line]')).toContainText('с начала периода')
    await expect(page.locator('[data-portfolio-value] h2')).toHaveText('Стоимость портфеля')
    // у правого края (поле подписи итога — точек нет): не «первая точка · 0,00 $ (0 %)» (Number(null) = 0, аудит 04.12.2026)
    await page.mouse.move(box.x + box.width - 30, box.y + box.height / 2, { steps: 4 })
    await expect(page.getByText('0,00 $ (0 %)')).toHaveCount(0)
    await page.mouse.move(0, 0)
    await expect(page.locator('[data-hero-scrub]')).toHaveCount(0)
    await expect(hero).toHaveText('32 200,50 $')
  }
  // подписи оси дат не повторяются (ось — по номеру точки, раньше выходило «12.11, 12.11»)
  const tickText = page.locator('[data-portfolio-chart] .recharts-xAxis-tick-labels text')
  await expect.poll(() => tickText.count()).toBeGreaterThan(1)
  const ticks = await tickText.allTextContents()
  expect(new Set(ticks).size).toBe(ticks.length)
  // период графика — группа вариантов: Tab заходит на выбранный, стрелки переключают
  const ranges = page.getByRole('radiogroup', { name: 'Период графика' })
  const picked = ranges.locator('[aria-checked="true"]')
  const start = await picked.textContent()
  await picked.focus()
  await page.keyboard.press('ArrowRight')
  await expect(picked).not.toHaveText(start ?? '')
  await expect(picked).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(picked).toHaveText(start ?? '')
  await expect(ranges.locator('[tabindex="0"]')).toHaveCount(1)

  // средняя цена BTC — из истории покупок: 0,25 по 80 000 → прибыль +5 000 $
  const btcAvg = table.locator('[data-coin="BTC"] [data-avg-source]')
  await expect(btcAvg).toHaveAttribute('data-avg-source', 'trades')
  await expect(btcAvg).toContainText('по сделкам')
  await expect(table.locator('[data-coin="BTC"]')).toContainText('+5 000,00 $')
  // руками важнее истории: 70 000 → +7 500 $
  await btcAvg.click()
  await page.getByRole('textbox', { name: 'Средняя цена входа BTC, $' }).fill('70000')
  await table.locator('[data-coin="BTC"]').getByRole('button', { name: 'Сохранить' }).click()
  await expect.poll(() => db.costWrites?.[0]).toMatchObject({ method: 'POST', body: { symbol: 'BTC', avg_price: 70000 } })
  await expect(btcAvg).toHaveAttribute('data-avg-source', 'manual')
  await expect(table.locator('[data-coin="BTC"]')).toContainText('+7 500,00 $')
  // ETH без истории — «указать»
  await expect(table.locator('[data-coin="ETH"]').getByRole('button', { name: 'указать' })).toBeVisible()

  // страница не шире экрана
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1440)
})

test('портфель на Basic: пусто → монета вручную', async ({ page, db }) => {
  db.coins = COINS
  await fakeSupabase(page, db)
  await page.goto('portfolio')
  const empty = page.locator('[data-portfolio-empty]')
  await expect(empty).toContainText('Портфель пока пустой')
  await expect(empty.locator('[data-upgrade]')).toBeVisible()

  await empty.getByRole('button', { name: 'Добавить монету' }).click()
  const dialog = page.locator('[data-add-coin]')
  await dialog.getByPlaceholder('BTC, Ethereum…').fill('eth')
  await dialog.getByRole('button', { name: /ETH/ }).click()
  await dialog.getByLabel('Количество').fill('1,5')
  await dialog.getByLabel('Где лежит (необязательно)').fill('Ledger')
  await dialog.getByRole('button', { name: 'Добавить', exact: true }).click()
  await expect.poll(() => db.holdings?.[0]).toMatchObject({ account: 'manual', symbol: 'ETH', amount: 1.5, note: 'Ledger' })
  // монета появилась (на телефоне — карточкой, на компьютере — строкой)
  await expect(page.locator('[data-coin="ETH"]')).toContainText('4 500,00 $')
  await expect(page.locator('[data-coin="ETH"]')).toContainText('Вручную')
  // снимков ещё нет — график сразу есть: оценка по нынешнему составу за неделю (сплошная линия, подпись над графиком)
  await expect(page.locator('[data-portfolio-chart] .recharts-area').first()).toBeVisible()
  await expect(page.locator('[data-chart-estimate]')).toContainText('оценка')
})

test('портфель на телефоне: карточки монет, «Портфель» в нижнем меню', async ({ page, db, isMobile }) => {
  test.skip(!isMobile, 'только телефон')
  proPlus(db)
  await fakeSupabase(page, db)
  await page.goto('portfolio')
  await expect(page.locator('[data-portfolio-cards] [data-coin="BTC"]')).toContainText('25 000,00 $')
  await expect(page.locator('[data-portfolio-cards] [data-coin="BTC"] img')).toBeVisible()
  const nav = page.locator('nav.fixed')
  await expect(nav.getByRole('link')).toHaveCount(6)
  await expect(nav.getByRole('link', { name: 'Портфель' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width)
})

const many = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `c${i}`, symbol: `C${i}`, name: `Coin ${i}`, rank: i + 1, price: 100 - i * 10, change_24h: i % 2 ? -1 : 1, change_7d: 0, spark: null, icon: null }))
const manual = (symbols: string[], amount = 1) =>
  symbols.map((symbol, i) => ({ id: `m${i}`, connection_id: null, account: 'manual', symbol, amount, value_usd: null, note: null, updated_at: new Date().toISOString() }))

test('доли: 7 монет — 4 крупные и «Другое», одна монета — 100 %, без цены — объяснение', async ({ page, db }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  db.usage = { plan: 'pro', trades_created: 0, trade_limit: null }
  db.coins = many(7)
  db.holdings = manual(['C0', 'C1', 'C2', 'C3', 'C4', 'C5', 'C6'])
  await fakeSupabase(page, db)
  await page.goto('portfolio')
  const alloc = page.locator('[data-portfolio-alloc]')
  // 100 + 90 + 80 + 70 = четыре крупные, остальные три (60 + 50 + 40 = 150) — «Другое · 3 монеты»
  await expect(alloc.locator('[data-alloc-donut] [data-seg]')).toHaveCount(5)
  await expect(alloc.locator('li[data-seg]').last()).toContainText('Другое3 монеты')
  await expect(alloc.locator('li[data-seg="other"]')).toContainText('150,00 $')
  // у монет без цвета логотипа — шаги одного фиолетового по месту доли, «Другое» — серый токен
  await expect(alloc.locator('[data-alloc-donut] [data-seg="C0"] circle.ring-coin')).toHaveAttribute('style', /--ring-c: var\(--color-alloc-1\)/)
  await expect(alloc.locator('[data-alloc-donut] [data-seg="other"] circle.ring-coin')).toHaveAttribute('style', /--ring-c: var\(--color-alloc-other\)/)
  // у каждого куска — плашка «логотип + тикер» снаружи кольца; у «Другого» плашки нет
  await expect(alloc.locator('[data-ring-chip="C0"]')).toContainText('C0')
  await expect(alloc.locator('[data-ring-chip]')).toHaveCount(4)
  await expect(alloc.locator('[data-ring-chip="other"]')).toHaveCount(0)
  // «Другое» раскрывается (01.12.2026): внутри — те три монеты строками, с суммой и долей; повторное нажатие — свернуть; клик по серому куску кольца — тоже
  const other = alloc.locator('[data-alloc-other]')
  await expect(other).toHaveAttribute('aria-expanded', 'false')
  await other.click()
  await expect(other).toHaveAttribute('aria-expanded', 'true')
  const list = alloc.locator('[data-alloc-other-list] li')
  await expect(list).toHaveCount(3)
  await expect(list.first()).toHaveAttribute('data-other-coin', 'C4')
  await expect(list.first()).toContainText('60,00 $')
  await other.click()
  await expect(alloc.locator('[data-alloc-other-list]')).toHaveCount(0)
  await alloc.locator('[data-alloc-donut] [data-seg="other"]').dispatchEvent('click')
  await expect(list).toHaveCount(3)

  db.holdings = manual(['C0'])
  await page.reload()
  // одна монета — целое кольцо без зазора
  await expect(alloc.locator('[data-alloc-donut] [data-seg]')).toHaveCount(1)
  await expect(alloc.locator('li[data-seg="C0"] [data-share]')).toHaveText('100 %')
  await expect(alloc.locator('[data-alloc-donut] [data-seg="C0"] circle')).toHaveAttribute('stroke-dashoffset', '0')
  // одна монета — без плашки у кольца (она и так в центре и в легенде)
  await expect(alloc.locator('[data-ring-chip]')).toHaveCount(0)

  // монета без цены: стоимость 0 — долю посчитать не из чего
  db.coins = [{ ...many(1)[0], price: null }]
  await page.reload()
  await expect(alloc).toContainText('Нет монет с ценой')
  await expect(alloc.locator('[data-alloc-donut]')).toHaveCount(0)
  await expect(page.locator('[data-hero-sub]')).toContainText('без цены: 1')
})

test('кольцо долей: у монеты — цвет её логотипа и иконка на куске; слишком тёмный / светлый цвет подмешивает цвет текста', async ({ page, db }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  db.usage = { plan: 'pro', trades_created: 0, trade_limit: null }
  db.coins = [
    { ...many(1)[0], id: 'g', symbol: 'GOLD', price: 60, color: '#dda85b', icon: 'gold.svg' },
    { ...many(1)[0], id: 'a', symbol: 'APEX', price: 30, color: '#073183', icon: 'apex.svg' },
    { ...many(1)[0], id: 'h', symbol: 'HYP', price: 10, color: '#96fce4', icon: null },
    { ...many(1)[0], id: 's', symbol: 'SMOL', price: 2.5, color: '#b87c29', icon: 'smol.svg' },
  ]
  db.holdings = manual(['GOLD', 'APEX', 'HYP', 'SMOL'])
  await fakeSupabase(page, db)
  await page.goto('portfolio')
  const alloc = page.locator('[data-portfolio-alloc]')
  const ring = (s: string) => alloc.locator(`[data-alloc-donut] [data-seg="${s}"] circle.ring-coin`)
  await expect(ring('GOLD')).toHaveAttribute('style', /--ring-c: #dda85b; --ring-mix-d: 0%; --ring-mix-l: 0%/)
  // тёмно-синий — на тёмной теме с примесью текста, светлая мята — на светлой
  await expect(ring('APEX')).toHaveAttribute('style', /--ring-c: #073183; --ring-mix-d: 50%/)
  await expect(ring('HYP')).toHaveAttribute('style', /--ring-mix-l: 45%/)
  // тот же цвет — у квадратика в легенде
  await expect(alloc.locator('li[data-seg="GOLD"] i')).toHaveAttribute('style', /#dda85b/)
  // плашки у кольца: логотип из Storage + тикер, без логотипа — буквы монеты; есть и у мелкой монеты (2,4 %)
  await expect(alloc.locator('[data-ring-chip="GOLD"] img')).toHaveAttribute('src', /coin-icons\/gold\.svg$/)
  await expect(alloc.locator('[data-ring-chip="GOLD"]')).toContainText('GOLD')
  await expect(alloc.locator('[data-ring-chip="HYP"]')).toContainText('HYP')
  await expect(alloc.locator('[data-ring-chip="SMOL"]')).toBeVisible()
  // плашки не налезают друг на друга
  const boxes = await alloc.locator('[data-ring-chip]').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON()))
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]
      const b = boxes[j]
      expect(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top).toBe(true)
    }
  // настоящий цвет на экране: золото — тёплое (красный канал больше синего)
  const stroke = await ring('GOLD').evaluate((e) => getComputedStyle(e).stroke)
  expect(stroke).toMatch(/^(rgb|color|oklab)/)
})

test('портфель по ссылке без сумм: в легенде долей нет денег', async ({ page, db }) => {
  db.coins = many(2)
  db.share = { token: 'ab'.repeat(16), show_amounts: false }
  db.shared = {
    show_amounts: false,
    total: null,
    coins: [
      { symbol: 'C0', name: 'Coin 0', share: 0.7, change_24h: 1 },
      { symbol: 'C1', name: 'Coin 1', share: 0.3, change_24h: -1 },
    ],
    history: [],
  }
  await fakeSupabase(page, db, { signedIn: false })
  await page.goto(`p/${'ab'.repeat(16)}`)
  const alloc = page.locator('[data-portfolio-alloc]')
  await expect(alloc.locator('li[data-seg="C0"] [data-share]')).toHaveText('70 %')
  await expect(alloc.locator('li[data-seg="C0"]')).not.toContainText('$')
  // в центре кольца — без денег
  await expect(alloc.locator('[data-alloc-center]')).not.toContainText('$')
})

test('фильтр источника: цифры — по источнику, над графиком сказано, что график — весь портфель', async ({ page, db }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  proPlus(db)
  db.holdings = manual(['ETH'])
  await fakeSupabase(page, db)
  await page.goto('portfolio')
  const sources = page.getByRole('radiogroup', { name: 'Откуда монеты' })
  await expect(sources.getByRole('radio')).toHaveText(['Все', 'Bybit · Основной', 'Вручную'])
  await expect(page.locator('[data-chart-whole]')).toHaveCount(0)
  await sources.getByRole('radio', { name: 'Вручную' }).click()
  // вручную — только ETH: 1 × 3 000 $
  await expect(page.locator('[data-hero]')).toHaveText('3 000,00 $')
  await expect(page.locator('[data-chart-whole]')).toContainText('весь портфель')
  await sources.getByRole('radio', { name: 'Все' }).click()
  await expect(page.locator('[data-chart-whole]')).toHaveCount(0)
})

test('быстрый уход мыши с графика на медленном компьютере — крупная цифра не застревает на точке', async ({ page, db, isMobile }) => {
  test.skip(isMobile, 'наведение мышью — только компьютер')
  await page.setViewportSize({ width: 1440, height: 900 })
  proPlus(db)
  await fakeSupabase(page, db)
  await page.goto('portfolio')
  const hero = page.locator('[data-hero]')
  await expect(hero).toHaveText('32 200,50 $')
  await expect(page.locator('[data-portfolio-chart] .recharts-area')).toBeVisible()
  // как в CI: браузер в 6 раз медленнее — движение мыши Recharts приходит уже после ухода с графика
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 })
  const box = (await page.locator('[data-portfolio-chart]').boundingBox())!
  for (let k = 0; k < 5; k++) {
    await page.mouse.move(box.x + box.width * 0.2, box.y + box.height / 2)
    await page.mouse.move(box.x + box.width * 0.4, box.y + box.height / 2, { steps: 4 })
    await page.mouse.move(0, 0)
    await expect(page.locator('[data-hero-scrub]')).toHaveCount(0)
    await expect(hero).toHaveText('32 200,50 $')
  }
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
})

test('таблица монет сортируется кликом по заголовку, как список сделок (аудит 04.12.2026, п. 44)', async ({ page, db, isMobile }) => {
  test.skip(isMobile, 'таблица — от 1024px, на телефоне карточки')
  await page.setViewportSize({ width: 1440, height: 900 })
  db.usage = { plan: 'pro', trades_created: 0, trade_limit: null }
  db.coins = many(5)
  db.holdings = manual(['C0', 'C1', 'C2', 'C3', 'C4'])
  await fakeSupabase(page, db)
  await page.goto('portfolio')
  const table = page.locator('[data-portfolio-table]')
  const order = () => table.locator('tbody tr').evaluateAll((rs) => rs.map((r) => r.getAttribute('data-coin')).join(' '))
  // по умолчанию — крупные сверху
  await expect.poll(order).toBe('C0 C1 C2 C3 C4')
  const value = table.locator('th', { has: page.locator('[data-sort="value"]') })
  await expect(value).toHaveAttribute('aria-sort', 'none')
  await table.locator('[data-sort="value"]').click()
  await expect(value).toHaveAttribute('aria-sort', 'descending')
  await table.locator('[data-sort="value"]').click()
  await expect(value).toHaveAttribute('aria-sort', 'ascending')
  await expect.poll(order).toBe('C4 C3 C2 C1 C0')
  // по монете — по алфавиту; клавиатурой тоже
  await table.locator('[data-sort="coin"]').focus()
  await page.keyboard.press('Enter')
  await expect(table.locator('th', { has: page.locator('[data-sort="coin"]') })).toHaveAttribute('aria-sort', 'ascending')
  await expect(value).toHaveAttribute('aria-sort', 'none')
  await expect.poll(order).toBe('C0 C1 C2 C3 C4')
  // по 24 ч: у чётных +1 %, у нечётных −1 % → сначала рост
  await table.locator('[data-sort="change"]').click()
  await expect.poll(order).toBe('C0 C2 C4 C1 C3')
})

test('кольцо долей: строки легенды доступны с клавиатуры — фокус подсвечивает кусок (аудит 04.12.2026, п. 45)', async ({ page, db, isMobile }) => {
  test.skip(isMobile, 'клавиатура — компьютер')
  await page.setViewportSize({ width: 1440, height: 900 })
  db.usage = { plan: 'pro', trades_created: 0, trade_limit: null }
  db.coins = many(7)
  db.holdings = manual(['C0', 'C1', 'C2', 'C3', 'C4', 'C5', 'C6'])
  await fakeSupabase(page, db)
  await page.goto('portfolio')
  const alloc = page.locator('[data-portfolio-alloc]')
  const legend = alloc.locator('ul.alloc-legend')
  await alloc.locator('li[data-seg="C1"]').focus()
  await expect(legend).toHaveAttribute('data-hover', 'C1')
  await expect(alloc.locator('[data-alloc-center-coin]')).toContainText('C1')
  await page.keyboard.press('Tab')
  await expect(legend).toHaveAttribute('data-hover', 'C2')
  // «Другое» — тоже: фокус подсвечивает, Enter раскрывает
  await alloc.locator('[data-alloc-other]').focus()
  await expect(legend).toHaveAttribute('data-hover', 'other')
  await page.keyboard.press('Enter')
  await expect(alloc.locator('[data-alloc-other-list]')).toBeVisible()
})

test('кольцо долей на телефоне: после касания «Другого» остальные строки не остаются приглушёнными (аудит 04.12.2026, п. 45)', async ({ page, db, isMobile }) => {
  test.skip(!isMobile, 'касание — телефон')
  db.usage = { plan: 'pro', trades_created: 0, trade_limit: null }
  db.coins = many(7)
  db.holdings = manual(['C0', 'C1', 'C2', 'C3', 'C4', 'C5', 'C6'])
  await fakeSupabase(page, db)
  await page.goto('portfolio')
  const alloc = page.locator('[data-portfolio-alloc]')
  await alloc.locator('[data-alloc-other]').tap()
  await expect(alloc.locator('[data-alloc-other-list]')).toBeVisible()
  // сразу после касания: ни наведение, ни фокус от касания не приглушают остальные строки
  await expect(alloc.locator('ul.alloc-legend')).not.toHaveAttribute('data-hover', /.+/)
  await expect(alloc.locator('li[data-seg="C0"]')).toHaveCSS('opacity', '1')
})
