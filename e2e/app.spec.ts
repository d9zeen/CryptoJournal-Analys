import { test, expect, fakeSupabase, makeTrade } from './fixtures'

const BINANCE_CSV = [
  'Date(UTC),Symbol,Side,Price,Quantity,Amount,Fee,Realized Profit',
  '2026-11-02 12:00:00,ETHUSDT,BUY,2900,1,2900,1.16USDT,100',
  '2026-11-02 10:00:00,ETHUSDT,SELL,3000,1,3000,1.2USDT,0',
  '2026-11-01 12:00:00,BTCUSDT,SELL,61000,0.01,610,0.2USDT,10',
  '2026-11-01 10:00:00,BTCUSDT,BUY,60000,0.01,600,0.2USDT,0',
].join('\n')

test.describe('вход', () => {
  test('гость попадает на страницу входа', async ({ page, db }) => {
    await fakeSupabase(page, db, { signedIn: false })
    await page.goto('dashboard')
    await expect(page).toHaveURL(/\/login$/)
    await expect(page.getByRole('heading', { name: 'Вход' })).toBeVisible()
  })

  test('регистрация не принимает пароль короче 6 символов', async ({ page, db }) => {
    await fakeSupabase(page, db, { signedIn: false })
    await page.goto('register')
    await page.getByLabel('Почта').fill('new@example.com')
    const field = page.getByLabel('Пароль', { exact: true })
    // правило видно до ошибки, повторять пароль не просим
    await expect(field).toHaveAccessibleDescription('Не короче 6 символов')
    await expect(page.locator('input[type="password"]')).toHaveCount(1)
    await field.fill('abc12')
    await page.getByRole('button', { name: 'Создать аккаунт' }).click()
    // ошибка — у самого поля, фокус в нём; начал исправлять — ошибка ушла
    await expect(field).toHaveAccessibleDescription('Пароль должен быть не короче 6 символов')
    await expect(field).toBeFocused()
    await expect(page.getByRole('alert')).toHaveCount(0)
    await field.fill('abc123')
    await expect(field).not.toHaveAttribute('aria-invalid', 'true')
  })

  test('регистрация: сказано про 7 дней Pro Plus, занятая почта — ошибка у поля почты', async ({ page, db }) => {
    db.emailTaken = true
    await fakeSupabase(page, db, { signedIn: false })
    await page.goto('register')
    await expect(page.locator('[data-trial]')).toHaveText('7 дней Pro Plus бесплатно. Потом можно остаться на Basic, он тоже бесплатный.')
    await page.getByLabel('Почта').fill('trader@example.com')
    await page.getByLabel('Пароль', { exact: true }).fill('qwerty12')
    await page.getByRole('button', { name: 'Создать аккаунт' }).click()
    await expect(page.getByLabel('Почта')).toHaveAccessibleDescription('Пользователь с таким email уже существует')
    await expect(page.getByLabel('Почта')).toBeFocused()
  })

  test('«Проверьте почту»: у известной почты — кнопка «Открыть почту», у своей на домене её нет', async ({ page, db }) => {
    db.confirmEmail = true
    await fakeSupabase(page, db, { signedIn: false })
    for (const [email, url] of [['new@gmail.com', 'https://mail.google.com/'], ['new@example.com', null]] as const) {
      await page.goto('register')
      await page.getByLabel('Почта').fill(email)
      await page.getByLabel('Пароль', { exact: true }).fill('qwerty12')
      await page.getByRole('button', { name: 'Создать аккаунт' }).click()
      const box = page.locator('[data-check-email]')
      await expect(box).toContainText(email)
      const open = box.getByRole('link', { name: 'Открыть почту' })
      if (url) await expect(open).toHaveAttribute('href', url)
      else await expect(open).toHaveCount(0)
    }
  })

  test('глазик показывает и прячет пароль', async ({ page, db }) => {
    await fakeSupabase(page, db, { signedIn: false })
    await page.goto('login')
    const field = page.getByLabel('Пароль', { exact: true })
    await field.fill('secret12')
    await expect(field).toHaveAttribute('type', 'password')
    await page.getByRole('button', { name: 'Показать пароль' }).click()
    await expect(field).toHaveAttribute('type', 'text')
    await expect(page.getByRole('button', { name: 'Скрыть пароль' })).toHaveAttribute('aria-pressed', 'true')
    await page.getByRole('button', { name: 'Скрыть пароль' }).click()
    await expect(field).toHaveAttribute('type', 'password')
  })

  test('неверный пароль: ошибка выезжает, поле подсвечено', async ({ page, db }) => {
    db.loginFails = true
    await fakeSupabase(page, db, { signedIn: false })
    await page.goto('login')
    await page.getByLabel('Почта').fill('trader@example.com')
    await page.getByLabel('Пароль', { exact: true }).fill('wrong-pass')
    await page.getByRole('button', { name: 'Войти' }).click()
    await expect(page.getByRole('alert')).toHaveText('Неверный email или пароль')
    await expect(page.getByLabel('Пароль', { exact: true })).toHaveAttribute('aria-invalid', 'true')
    await expect(page).toHaveURL(/\/login$/)
  })

  test('вход: галочка в кнопке и переход в дневник', async ({ page, db }) => {
    await fakeSupabase(page, db, { signedIn: false })
    await page.goto('login')
    await page.getByLabel('Почта').fill('trader@example.com')
    await page.getByLabel('Пароль', { exact: true }).fill('secret12')
    await page.getByRole('button', { name: 'Войти' }).click()
    await expect(page).toHaveURL(/\/dashboard$/)
  })

  test('регистрация с подтверждением почты: экран «Проверьте почту», повторная отправка через 0:30', async ({ page, db }) => {
    db.confirmEmail = true
    await fakeSupabase(page, db, { signedIn: false })
    await page.clock.install()
    await page.goto('register')
    await page.getByLabel('Почта').fill('new@example.com')
    await page.getByLabel('Пароль', { exact: true }).fill('qwerty')
    // полоска надёжности только подсказывает: простой пароль из 6 символов разрешён
    await expect(page.getByText('Слабый')).toBeVisible()
    await page.getByRole('button', { name: 'Создать аккаунт' }).click()
    const box = page.locator('[data-check-email]')
    await expect(box.getByRole('heading', { name: 'Проверьте почту' })).toBeVisible()
    await expect(box).toContainText('new@example.com')
    const resend = box.getByRole('button', { name: /Отправить ещё раз/ })
    await expect(resend).toBeDisabled()
    await expect(resend).toContainText('0:30')
    await page.clock.runFor(31_000)
    await expect(resend).toBeEnabled()
    await resend.click()
    await expect(box.getByText('Отправили ещё раз.')).toBeVisible()
    expect(db.authCalls?.some((c) => c.path === '/auth/v1/resend')).toBe(true)
    // язык писем: шаблоны Supabase выбирают текст по user_metadata.lang (docs/email-templates)
    expect(db.authCalls?.find((c) => c.path === '/auth/v1/signup')?.body).toMatchObject({ data: { lang: 'ru' } })
  })

  test('регистрация без подтверждения почты: сразу в дневник', async ({ page, db }) => {
    await fakeSupabase(page, db, { signedIn: false })
    await page.goto('register')
    await page.getByLabel('Почта').fill('new@example.com')
    await page.getByLabel('Пароль', { exact: true }).fill('qwerty12')
    await page.getByRole('button', { name: 'Создать аккаунт' }).click()
    await expect(page).toHaveURL(/\/dashboard$/)
    await expect(page.locator('[data-check-email]')).toHaveCount(0)
  })

  test('при включённой 2FA после пароля спрашивается код', async ({ page, db }) => {
    db.factors = [{ id: 'f1', factor_type: 'totp', status: 'verified', friendly_name: 'x', created_at: '', updated_at: '' }]
    await fakeSupabase(page, db)
    await page.goto('dashboard')
    await expect(page.getByRole('heading', { name: 'Подтверждение входа' })).toBeVisible()
    await expect(page.getByText('Реализованный PnL')).toHaveCount(0)
    // неверный код — ошибка у поля, поле пустое и в фокусе; верный — в дневник
    const code = page.getByLabel('Код из приложения')
    await code.fill('000000')
    await page.getByRole('button', { name: 'Подтвердить' }).click()
    await expect(code).toHaveAccessibleDescription('Код не подошёл. Проверьте время на телефоне и попробуйте новый код.')
    await expect(code).toHaveValue('')
    await expect(code).toBeFocused()
    await code.fill('123456')
    await page.getByRole('button', { name: 'Подтвердить' }).click()
    await expect(page.getByRole('heading', { name: 'Статистика', level: 1 })).toBeVisible()
  })
})

test.describe('дашборд и сделки', () => {
  test('дашборд считает статистику и рисует графики', async ({ page, db }) => {
    db.trades = Array.from({ length: 12 }, (_, i) => makeTrade(i))
    await fakeSupabase(page, db)
    await page.goto('dashboard')
    await expect(page.getByText('Реализованный PnL')).toBeVisible()
    await expect(page.getByText('сделок: 12').first()).toBeVisible()
    await expect(page.locator('.recharts-surface').first()).toBeVisible()
  })

  test('кривая капитала: $ / % и таблица сделок в отдельном окне', async ({ page, db }) => {
    db.trades = Array.from({ length: 12 }, (_, i) => makeTrade(i))
    await fakeSupabase(page, db)
    await page.goto('dashboard')
    await expect(page.getByRole('heading', { name: 'Кривая капитала' })).toBeVisible()
    await page.getByRole('radio', { name: '%' }).click()
    await expect(page.getByText('Накопленный PnL в % от депозита')).toBeVisible()
    await page.getByRole('button', { name: 'Таблица сделок' }).click()
    const dialog = page.getByRole('dialog', { name: 'Таблица сделок' })
    await expect(dialog).toBeVisible()
    await expect(dialog.locator('tbody tr')).toHaveCount(12)
    await expect(dialog.locator('tbody tr').first()).toContainText('%')
    await dialog.getByRole('button', { name: 'Закрыть' }).click()
    await expect(dialog).toBeHidden()
  })

  test('вкладка «Разбор»: таблицы ушли с дашборда сюда, меню — иконки с подписью', async ({ page, db }, info) => {
    db.trades = Array.from({ length: 6 }, (_, i) => makeTrade(i))
    await fakeSupabase(page, db)
    await page.goto('dashboard')
    await expect(page.getByText('Реализованный PnL')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Сетапы' })).toHaveCount(0)
    const link = page.getByRole('link', { name: 'Разбор' })
    if (info.project.name === 'desktop') {
      // широкий экран: подпись видна в самой панели, всплывающая подсказка — только у узкой панели (планшет)
      await expect(link.getByText('Разбор', { exact: true }).filter({ visible: true })).toBeVisible()
      await page.setViewportSize({ width: 900, height: 800 })
      await link.hover()
      await expect(page.getByRole('tooltip', { name: 'Разбор' })).toBeVisible()
    }
    await link.click()
    await expect(page).toHaveURL(/\/analysis$/)
    await expect(page.getByRole('heading', { name: 'Разбор сделок' })).toBeVisible()
    // одна таблица и вкладки над ней; Long / Short — тоже вкладка (01.12.2026)
    for (const name of ['Сетапы', 'Ошибки', 'Пары', 'Эмоции', 'Long / Short']) await expect(page.getByRole('tab', { name: new RegExp(`^${name}`) })).toBeVisible()
  })

  test('«Разбор»: суммы в таблицах видны целиком на 390 и 1440', async ({ page, db }) => {
    db.listNames = ['Пробой уровня после долгого боковика', 'Отбой', 'Вход без стопа и без плана', 'FOMO']
    db.trades = Array.from({ length: 40 }, (_, i) =>
      makeTrade(i, {
        pnl: i % 3 === 0 ? -(1200 + i * 37.13) : 2400 + i * 41.27,
        symbol: ['1000PEPEUSDT', 'BTCUSDT', 'ETHUSDT', 'DOGEUSDT'][i % 4],
        setup_id: `s${1 + (i % 4)}`,
        emotion_id: `s${1 + ((i + 1) % 4)}`,
        trade_mistakes: i % 3 === 0 ? [{ tag_id: `s${1 + (i % 4)}` }] : [],
      }),
    )
    await fakeSupabase(page, db)
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      for (const tab of ['setups', 'mistakes', 'pairs', 'emotions', 'side']) {
      await page.goto(`analysis?tab=${tab}`)
      const cells = page.locator('[data-money]').filter({ visible: true })
      await expect(cells.first()).toContainText('$')
      const clipped = await cells.evaluateAll((els) =>
        els
          .filter((td) => {
            const card = td.closest('table')!.parentElement!.getBoundingClientRect()
            const r = td.getBoundingClientRect()
            const inner = [td, ...td.querySelectorAll('*')].some((e) => e.scrollWidth > e.clientWidth + 1)
            return inner || r.right > card.right + 1
          })
          .map((e) => e.textContent),
      )
      expect(clipped, `обрезаны на ${width}px`).toEqual([])
      }
    }
  })

  test('свой диапазон: календарь с быстрыми вариантами, применяется кнопкой', async ({ page, db }) => {
    db.trades = Array.from({ length: 6 }, (_, i) => makeTrade(i))
    await fakeSupabase(page, db)
    await page.goto('dashboard')
    await page.getByRole('radio', { name: 'Свой диапазон' }).click()
    const picker = page.getByRole('dialog', { name: 'Свой диапазон' })
    await expect(picker).toBeVisible()
    await expect(picker.getByRole('button', { name: 'Применить' })).toBeDisabled()
    await picker.getByRole('button', { name: 'Прошлый месяц' }).click()
    await picker.getByRole('button', { name: 'Применить' }).click()
    await expect(picker).toBeHidden()
    await expect(page.getByRole('radio', { name: /—/ })).toHaveAttribute('aria-checked', 'true')
    // Esc закрывает без изменений
    await page.getByRole('radio', { name: /—/ }).click()
    await expect(picker).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(picker).toBeHidden()
  })

  test('список сделок по умолчанию за всё время (старые сделки видны)', async ({ page, db }) => {
    db.trades = [makeTrade(0, { symbol: 'OLDUSDT', entry_at: '2025-01-05T10:00:00Z', exit_at: '2025-01-05T12:00:00Z' })]
    await fakeSupabase(page, db)
    await page.goto('trades')
    // пара — плашкой «логотип + тикер»: OLDUSDT → OLD
    await expect(page.locator('[data-coin-chip="OLD"]').filter({ visible: true }).first()).toBeVisible()
    // котировка пары не теряется: «OLD/USDT» и маленький логотип USDT поверх (владелец 28.11.2026: «а USDT где потерял?»)
    const chip = page.locator('[data-coin-chip="OLD"]').filter({ visible: true }).first()
    await expect(chip).toHaveAttribute('data-quote', 'USDT')
    await expect(chip).toContainText('OLD/USDT')
    await expect(chip.locator('[data-quote-icon]')).toHaveCount(1)
  })

  test('логотипы монет: в базу — только нужные монеты и поля логотипа, без мини-графиков (аудит 04.12.2026)', async ({ page, db }) => {
    db.trades = [makeTrade(0, { symbol: 'BTCUSDT' }), makeTrade(1, { symbol: 'ETHUSDT' })]
    db.coins = [
      { id: 'bitcoin', symbol: 'BTC', name: 'Bitcoin', rank: 1, price: 90000, change_24h: 0, change_7d: 0, spark: [1, 2, 3], icon: 'bitcoin.svg', color: null },
      { id: 'ethereum', symbol: 'ETH', name: 'Ethereum', rank: 2, price: 3000, change_24h: 0, change_7d: 0, spark: [1, 2, 3], icon: 'ethereum.svg', color: null },
      { id: 'solana', symbol: 'SOL', name: 'Solana', rank: 5, price: 200, change_24h: 0, change_7d: 0, spark: [1, 2, 3], icon: 'solana.svg', color: null },
    ]
    const asks: URL[] = []
    page.on('request', (r) => {
      if (r.url().includes('/rest/v1/coins')) asks.push(new URL(r.url()))
    })
    await fakeSupabase(page, db)
    await page.goto('trades')
    const btc = page.locator('[data-coin-chip="BTC"]').filter({ visible: true }).first()
    await expect(btc.locator('img').first()).toHaveAttribute('src', /bitcoin\.svg/)
    expect(asks.length).toBeGreaterThan(0)
    // один общий запрос на все плашки страницы, без spark; монеты — только из сделок (BTC, ETH и котировка USDT)
    expect(asks.length).toBeLessThanOrEqual(2)
    for (const u of asks) {
      expect(u.searchParams.get('select')).not.toContain('spark')
      expect(u.searchParams.get('symbol') ?? '').toMatch(/^in\./)
      expect(u.searchParams.get('symbol')).not.toContain('SOL')
    }
  })

  test('пустой дневник предлагает импорт', async ({ page, db }) => {
    await fakeSupabase(page, db)
    await page.goto('trades')
    await expect(page.getByRole('button', { name: 'Загрузить файл с биржи' })).toBeVisible()
  })

  test('шапка телефона 390px: «+ Новая сделка» есть на /trades, но не на /trades/new и /trades/:id', async ({ page, db }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    db.trades = [makeTrade(0)]
    await fakeSupabase(page, db)
    const plus = page.locator('header').getByRole('link', { name: 'Новая сделка' })
    await page.goto('trades')
    await expect(plus).toBeVisible()
    await plus.click()
    await expect(page).toHaveURL(/\/trades\/new$/)
    await expect(page.getByRole('heading', { name: 'Новая сделка' })).toBeVisible()
    await expect(plus).toHaveCount(0)
    await page.goto(`trades/${db.trades[0].id}`)
    await expect(page.getByRole('button', { name: 'Сохранить сделку' })).toBeVisible()
    await expect(plus).toHaveCount(0)
  })

  test('форма сделки на телефоне 390px: «Сохранить» в заголовке, нижнего меню нет, поля не закрыты', async ({ page, db }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await fakeSupabase(page, db)
    await page.goto('trades/new')
    const save = page.getByRole('button', { name: 'Сохранить сделку' })
    await expect(save).toHaveCount(1) // нижней полосы с кнопками нет — одна кнопка, в заголовке
    await expect(save).toHaveText('Сохранить')
    const head = (await page.getByRole('heading', { name: 'Новая сделка' }).boundingBox())!
    const btn = (await save.boundingBox())!
    expect(Math.abs(btn.y + btn.height / 2 - (head.y + head.height / 2))).toBeLessThan(12)
    await expect(page.getByRole('link', { name: 'Календарь' })).toHaveCount(0) // нижнего меню нет
    // «Размер позиции» доводим до низа экрана: поверх него ничего не лежит
    const size = page.getByLabel('Размер позиции, $')
    await size.evaluate((el) => el.scrollIntoView({ block: 'end' }))
    const b = (await size.boundingBox())!
    expect(b.y + b.height).toBeLessThanOrEqual(844)
    const top = await page.evaluate(([x, y]) => (document.elementFromPoint(x, y) as HTMLElement | null)?.closest('input')?.id ?? null, [b.x + 10, b.y + b.height - 4])
    expect(top).toBe(await size.getAttribute('id'))
    // сохранение работает
    await page.getByLabel('Пара').fill('BTCUSDT')
    await page.getByLabel('Цена входа').fill('60000')
    await page.getByLabel('Цена выхода').fill('61000')
    await size.fill('600')
    await save.click()
    await expect(page).toHaveURL(/\/trades$/)
    expect(db.inserted.find((x) => x.table === 'trades')!.body).toMatchObject({ symbol: 'BTCUSDT', size_usd: 600 })
    await expect(page.getByRole('link', { name: 'Календарь' })).toBeVisible() // в списке сделок меню снова есть
  })

  test('форма сделки: проверка полей и расчёт PnL', async ({ page, db }) => {
    await fakeSupabase(page, db)
    await page.goto('trades/new')
    await page.getByRole('button', { name: 'Сохранить сделку' }).click()
    await expect(page.getByText('Исправьте ошибки в форме.')).toBeVisible()

    await page.getByLabel('Пара').fill('BTCUSDT')
    await page.getByLabel('Цена входа').fill('60000')
    await page.getByLabel('Цена выхода').fill('61 000')
    await page.getByLabel('Размер позиции, $').fill('600')
    await page.getByLabel('Комиссии, $').fill('0,6')
    await expect(page.getByText('+9,40 $')).toBeVisible() // (61000−60000)×0.01 − 0.6
    await page.getByRole('button', { name: 'Сохранить сделку' }).click()
    await expect(page).toHaveURL(/\/trades$/)
    const sent = db.inserted.find((x) => x.table === 'trades')!.body as Record<string, unknown>
    expect(sent).toMatchObject({ symbol: 'BTCUSDT', side: 'long', entry_price: 60000, exit_price: 61000, size_usd: 600, pnl: 9.4 })
  })
})

test.describe('импорт', () => {
  test('файл Binance: биржа определена, сделки собраны и импортированы', async ({ page, db }) => {
    await fakeSupabase(page, db)
    await page.goto('import')
    await page.locator('input[type=file]').setInputFiles({ name: 'binance-futures.csv', mimeType: 'text/csv', buffer: Buffer.from(BINANCE_CSV) })
    await expect(page.getByLabel('Биржа').locator('option').first()).toHaveText('Авто: Binance')
    // B «Сканер»: сайт сам подписал колонки файла
    const scan = page.locator('[data-scan]')
    await expect(scan).toContainText('Узнали файл: Binance')
    await expect(scan.locator('[data-scan-label="symbol"]')).toHaveText('Пара')
    await expect(page.getByText('Новых: 2')).toBeVisible()
    await page.getByRole('button', { name: 'Импортировать 2' }).click()
    await expect(page.getByText('Готово: импортировано сделок — 2.')).toBeVisible()
    const rows = db.inserted.filter((x) => x.table === 'trades').flatMap((x) => x.body as Record<string, unknown>[])
    expect(rows).toHaveLength(2)
    expect(rows.map((r) => [r.symbol, r.side, r.exchange, r.source])).toEqual([
      ['BTCUSDT', 'long', 'binance', 'import'],
      ['ETHUSDT', 'short', 'binance', 'import'],
    ])
    expect(db.imports[0]).toMatchObject({ exchange: 'binance', rows_imported: 2 })
  })

  test('файл Trading 212: узнан по колонкам, пополнения и дивиденды пропущены, акции — спот', async ({ page, db }) => {
    await fakeSupabase(page, db)
    await page.goto('import')
    const csv = [
      'Action,Time,ISIN,Ticker,Name,Notes,ID,No. of shares,Price / share,Currency (Price / share),Exchange rate,Result,Currency (Result),Total,Currency (Total),Currency conversion fee,Currency (Currency conversion fee)',
      'Deposit,2026-10-01 09:00:00,,,,,dep-1,,,,,,,1000.00,USD,,',
      'Market buy,2026-10-02 15:31:10,US0378331005,AAPL,Apple,,EOF100,2,220.00,USD,1.00,,,440.00,USD,,',
      'Dividend (Dividend),2026-10-05 10:00:00,US0378331005,AAPL,Apple,,,2,0.25,USD,1.00,,,0.43,USD,,',
      'Market sell,2026-10-09 16:02:44,US0378331005,AAPL,Apple,,EOF101,2,231.50,USD,1.00,23.00,USD,463.00,USD,,',
    ].join('\n')
    await page.locator('input[type=file]').setInputFiles({ name: 'from_2026-10-01_to_2026-10-31.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) })
    await expect(page.getByLabel('Биржа').locator('option').first()).toHaveText('Авто: Trading 212')
    await expect(page.getByText('Новых: 1')).toBeVisible()
    await page.getByRole('button', { name: 'Импортировать 1' }).click()
    await expect(page.getByText('Готово: импортировано сделок — 1.')).toBeVisible()
    const rows = db.inserted.filter((x) => x.table === 'trades').flatMap((x) => x.body as Record<string, unknown>[])
    expect(rows.map((r) => [r.symbol, r.side, r.exchange, r.market_type, r.pnl])).toEqual([['AAPL', 'long', 'trading212', 'spot', 23]])
  })

  test('даты через косую без подсказки в файле (03/11/2026) — сайт спрашивает, день впереди или месяц', async ({ page, db }) => {
    await fakeSupabase(page, db)
    await page.goto('import')
    const file = (day: string) => ({
      name: 'dates.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(['Symbol,Side,Open time,Close time,Entry price,Exit price,Qty,Closed PnL', `BTCUSDT,Long,${day}/2026 10:00:00,${day}/2026 12:00:00,100,110,1,10`].join('\n')),
    })
    await page.locator('input[type=file]').setInputFiles(file('03/11'))
    const order = page.getByLabel('Даты в файле')
    await order.selectOption('true')
    await expect(order.locator('option:checked')).toContainText('3 ноября')
    await page.getByRole('button', { name: 'Импортировать 1' }).click()
    await expect(page.getByText('Готово: импортировано сделок — 1.')).toBeVisible()
    const rows = db.inserted.filter((x) => x.table === 'trades').flatMap((x) => x.body as Record<string, unknown>[])
    expect(String(rows[0].exit_at)).toMatch(/^2026-11-03/)
    // число больше 12 — всё понятно, вопроса нет
    await page.goto('import')
    await page.locator('input[type=file]').setInputFiles(file('25/11'))
    await expect(page.getByText('Новых: 1')).toBeVisible()
    await expect(order).toHaveCount(0)
  })

  test('большой файл: при записи в базу — полоса прогресса «500 из 1 040 сделок» (по пачкам)', async ({ page, db }) => {
    db.usage = { plan: 'pro_plus', trades_created: 0, trade_limit: null }
    await fakeSupabase(page, db)
    // каждую пачку «база» отвечает с задержкой — успеваем увидеть полосу
    await page.route('**/rest/v1/trades*', async (route) => {
      if (route.request().method() === 'POST') await new Promise((r) => setTimeout(r, 700))
      await route.fallback()
    })
    const base = Date.UTC(2026, 9, 1, 0)
    const lines = ['Date(UTC),Symbol,Side,Price,Quantity,Amount,Fee,Realized Profit']
    for (let i = 0; i < 1040; i++) {
      const at = (ms: number) => new Date(base + i * 2 * 3_600_000 + ms).toISOString().slice(0, 19).replace('T', ' ')
      lines.push(`${at(0)},BTCUSDT,BUY,60000,0.01,600,0.2USDT,0`, `${at(3_600_000)},BTCUSDT,SELL,61000,0.01,610,0.2USDT,10`)
    }
    await page.goto('import')
    await page.locator('input[type=file]').setInputFiles({ name: 'binance-big.csv', mimeType: 'text/csv', buffer: Buffer.from(lines.join('\n')) })
    await page.getByRole('button', { name: /Импортировать 1\s?040/ }).click()
    const bar = page.getByRole('progressbar', { name: 'Записываю сделки…' })
    await expect(bar).toContainText(/500 из 1\s040 сделок/)
    await expect(bar).toHaveAttribute('aria-valuenow', '500')
    // окошко в углу показывает тот же прогресс
    await expect(page.locator('[data-activity-item="file"]')).toContainText(/500 из 1\s040 сделок/)
    await expect(page.getByText(/Готово: импортировано сделок — 1\s?040/)).toBeVisible()
    // E «В календарь»: дни месяца последней сделки окрашиваются
    const done = page.locator('[data-import-done]')
    await expect(done).toHaveAttribute('data-landed', 'all', { timeout: 15_000 })
    expect(await done.locator('[data-cal-day][data-lit]').count()).toBeGreaterThan(5)
    await expect(done.getByRole('link', { name: /Открыть календарь/ })).toHaveAttribute('href', /calendar\?day=2026-/)
    await expect(bar).toHaveCount(0)
    // окошко остаётся и на другой странице, со ссылкой «К сделкам»
    await expect(page.locator('[data-activity-item="file"]')).toHaveAttribute('data-status', 'done')
    await page.goto('trades')
    await expect(page.locator('[data-activity]')).toHaveCount(0) // после перезагрузки страницы окошка нет — загрузка уже закончилась
  })
})

test.describe('настройки', () => {
  test('включение 2FA показывает QR-код', async ({ page, db }) => {
    await fakeSupabase(page, db)
    await page.goto('settings#security')
    await page.getByRole('button', { name: 'Включить 2FA' }).click()
    const qr = page.getByAltText('QR-код для приложения-аутентификатора')
    await expect(qr).toBeVisible()
    expect(await qr.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0)
    // белое поле вокруг QR в обеих темах (аудит 04.12.2026: в светлой стоял почти чёрный фон — угловые квадраты сливались с рамкой)
    for (const theme of ['light', 'dark']) {
      await page.evaluate((th) => (document.documentElement.dataset.theme = th), theme)
      expect(await qr.evaluate((i) => getComputedStyle(i).backgroundColor), theme).toBe('rgb(255, 255, 255)')
    }
    await expect(page.getByText('JBSWY3DPEHPK3PXP')).toBeVisible()
  })
})

test.describe('настройки: вкладки', () => {
  test('на 390px «Оформление» (вместе с тегами) не длиннее двух экранов', async ({ page, db }) => {
    db.usage = { plan: 'pro_plus', trades_created: 3, trade_limit: null }
    await page.setViewportSize({ width: 390, height: 844 })
    await fakeSupabase(page, db)
    for (const tab of ['look']) {
      await page.goto(`settings#${tab}`)
      await expect(page.getByRole('tab', { selected: true })).toBeVisible()
      await page.waitForTimeout(200)
      const h = await page.evaluate(() => document.documentElement.scrollHeight)
      expect(h, tab).toBeLessThanOrEqual(844 * 2)
    }
  })

  test('ссылки ведут на нужную вкладку: окошко тарифа → «Подписка»', async ({ page, db }) => {
    test.skip((page.viewportSize()?.width ?? 0) < 1024, 'пилюля тарифа у логотипа — на широком экране')
    db.usage = { plan: 'pro', trades_created: 3, trade_limit: null }
    await fakeSupabase(page, db)
    await page.goto('dashboard')
    await page.getByRole('button', { name: 'Тариф: Pro' }).click()
    await page.getByRole('dialog', { name: 'Тариф' }).getByRole('link', { name: 'Подписка и оплата' }).click()
    await expect(page).toHaveURL(/\/settings#plan$/)
    await expect(page.getByRole('tab', { name: 'Аккаунт' })).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('[data-plan="pro"] [data-current]')).toContainText('Ваш тариф')
  })
})

test.describe('оформление', () => {
  test('тема переключается (шапка, на узком телефоне — настройки) и запоминается после перезагрузки', async ({ page, db }) => {
    await fakeSupabase(page, db)
    await page.goto('dashboard')
    const html = page.locator('html')
    await expect(html).toHaveAttribute('data-theme', 'light') // светлая по умолчанию
    if ((page.viewportSize()?.width ?? 0) < 640) {
      // на узком телефоне в шапке только язык EN | RU, тема — в «Настройки → Оформление»
      await expect(page.getByRole('button', { name: 'Тёмная тема' }).filter({ visible: true })).toHaveCount(0)
      await page.goto('settings#appearance')
      await page.getByRole('radio', { name: 'Тёмная' }).click()
    } else {
      await page.getByRole('button', { name: 'Тёмная тема' }).filter({ visible: true }).first().click()
    }
    await expect(html).not.toHaveAttribute('data-theme', 'light')
    await page.reload()
    await expect(html).not.toHaveAttribute('data-theme', 'light')
    await page.goto('settings#appearance')
    await page.getByRole('radio', { name: 'Светлая' }).click()
    await expect(html).toHaveAttribute('data-theme', 'light')
  })

  test('оттенки: по четыре у светлой и тёмной, выбор помнится у каждого режима и ставится до загрузки', async ({ page, db }) => {
    await fakeSupabase(page, db)
    await page.goto('settings#appearance')
    const html = page.locator('html')
    const shades = page.getByRole('radiogroup', { name: 'Оттенок' })
    // светлая: четыре превью без названий, впереди кобальт, чернила, янтарь; выбран основной (последний, единственный фиолетовый), атрибута оттенка нет
    await expect(shades.getByRole('radio')).toHaveCount(4)
    await expect(shades.getByRole('radio', { name: 'Светлая, оттенок 4' })).toHaveAttribute('aria-checked', 'true')
    await expect(html).not.toHaveAttribute('data-variant')
    await shades.getByRole('radio', { name: 'Светлая, оттенок 1' }).click()
    await expect(html).toHaveAttribute('data-variant', 'cobalt')
    await expect(html).toHaveAttribute('data-theme', 'light')
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor)
    expect(bg).toBe('rgb(242, 244, 247)')
    // тёмная: свои четыре, основной — сине-чёрный; выбираем второй (чернила)
    await page.getByRole('radiogroup', { name: 'Тема' }).getByRole('radio', { name: 'Тёмная' }).click()
    await expect(html).not.toHaveAttribute('data-variant')
    await expect(shades.getByRole('radio')).toHaveCount(4)
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(14, 16, 22)')
    await shades.getByRole('radio', { name: 'Тёмная, оттенок 2' }).click()
    await expect(html).toHaveAttribute('data-variant', 'ink')
    // после перезагрузки — сразу чернила (public/theme-init.js, без вспышки)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(html).toHaveAttribute('data-variant', 'ink')
    await expect(html).not.toHaveAttribute('data-theme', 'light')
    // обратно на светлую — её оттенок (кобальт) остался свой
    await page.getByRole('radiogroup', { name: 'Тема' }).getByRole('radio', { name: 'Светлая' }).click()
    await expect(html).toHaveAttribute('data-variant', 'cobalt')
    await expect(shades.getByRole('radio', { name: 'Светлая, оттенок 1' })).toHaveAttribute('aria-checked', 'true')
  })

  test('убранный оттенок, выбранный раньше, — основной, а не пустая тема', async ({ page, db }) => {
    await fakeSupabase(page, db)
    await page.addInitScript(() => {
      localStorage.setItem('cj-theme-v2', 'dark')
      localStorage.setItem('cj-theme-dark', 'graphite')
    })
    await page.goto('settings#look')
    await expect(page.getByRole('radiogroup', { name: 'Оттенок' }).getByRole('radio', { name: 'Тёмная, оттенок 4' })).toHaveAttribute('aria-checked', 'true')
    await expect(page.locator('html')).not.toHaveAttribute('data-variant')
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(14, 16, 22)')
  })

  test('янтарь: свои плюс и минус, тёмный текст на кнопке; выбранная палитра плюса и минуса главнее оттенка', async ({ page, db }) => {
    await fakeSupabase(page, db)
    await page.goto('settings#look')
    const html = page.locator('html')
    const token = (name: string) => page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name)
    await page.getByRole('radiogroup', { name: 'Оттенок' }).getByRole('radio', { name: 'Светлая, оттенок 3' }).click()
    await expect(html).toHaveAttribute('data-variant', 'honey')
    expect(await token('--color-profit')).toBe('#058461')
    expect(await token('--color-on-primary')).toBe('#1c140c')
    // ссылки темнее кнопки: янтарный текст на белом был бы бледным
    expect(await token('--text-color-primary')).toBe('#844b07')
    await page.evaluate(() => (document.documentElement.dataset.palette = 'sky_coral'))
    expect(await token('--color-profit')).toBe('#1f78b4')
  })

  test('главная: тема переключается в шапке, без вспышки после перезагрузки', async ({ page, db }) => {
    // уже 440px кнопки темы в шапке главной нет (там «Начать»), тема — в настройках
    if ((page.viewportSize()?.width ?? 0) < 440) await page.setViewportSize({ width: 440, height: 900 })
    await fakeSupabase(page, db, { signedIn: false })
    await page.goto('')
    const html = page.locator('html')
    await expect(html).toHaveAttribute('data-theme', 'light') // светлая по умолчанию
    await expect(page.getByText('карта не нужна')).toHaveCount(0)
    await page.getByRole('button', { name: 'Тёмная тема' }).click()
    await expect(html).not.toHaveAttribute('data-theme', 'light')
    // выбор помнится и ставится ещё до загрузки приложения (public/theme-init.js)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(html).not.toHaveAttribute('data-theme', 'light')
    await page.getByRole('button', { name: 'Светлая тема' }).click()
    await expect(html).toHaveAttribute('data-theme', 'light')
  })
})

test.describe('админка', () => {
  const user = (over: Record<string, unknown>) => ({
    id: 'u1', email: 'friend@example.com', created_at: '2026-10-01T10:00:00Z', last_sign_in_at: '2026-11-04T10:00:00Z',
    plan: 'free', plan_until: null, plan_trial: false, effective_plan: 'free', trades_month: 30, trades_total: 120, is_admin: false, ...over,
  })

  test('без сессии прямой вход в админку ведёт на страницу входа', async ({ page, db }) => {
    await fakeSupabase(page, db, { signedIn: false })
    await page.goto('admin')
    await expect(page).toHaveURL(/\/login$/)
    expect(db.adminRequests ?? []).toEqual([])
  })

  test('обычный пользователь не видит щит, прямой вход возвращает в статистику без admin-RPC', async ({ page, db }) => {
    await fakeSupabase(page, db)
    const checked = page.waitForResponse((res) => res.url().includes('/rpc/is_admin') && res.request().method() === 'POST')
    await page.goto('settings#account')
    await checked
    await expect(page.getByRole('heading', { name: 'Настройки', exact: true })).toBeVisible()
    // Проверяем и скрытое на телефоне верхнее меню, и ссылку внутри настроек.
    await expect(page.locator('a[href$="/admin"]')).toHaveCount(0)
    await page.goto('admin')
    await expect(page).toHaveURL(/\/dashboard$/)
    await expect(page.getByRole('link', { name: 'Статистика' })).toBeVisible()
    await expect(page.locator('a[href$="/admin"], [data-admin-pay]')).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Админка' })).toHaveCount(0)
    expect(db.adminRequests ?? []).toEqual([])
  })

  test('админ видит щит на компьютере, ссылку на телефоне и может открыть прямой адрес', async ({ page, db }) => {
    db.isAdmin = true
    db.adminUsers = [user({})]
    await fakeSupabase(page, db)
    await page.goto('admin')
    await expect(page.getByRole('heading', { name: 'Админка', exact: true })).toBeVisible()
    await expect(page.getByText('friend@example.com')).toBeVisible()
    if ((page.viewportSize()?.width ?? 0) < 768) {
      await page.goto('settings#account')
      await expect(page.getByRole('link', { name: 'Админка' })).toBeVisible()
    } else {
      await expect(page.locator('[data-shot="nav-capsule"] a[href$="/admin"] svg')).toBeVisible()
    }
  })

  test('при отзыве доступа старый ответ для меню не открывает админку', async ({ page, db }) => {
    db.isAdmin = true
    await fakeSupabase(page, db)
    await page.goto('settings#account')
    const link = page.getByRole('link', { name: 'Админка' }).filter({ visible: true }).first()
    await expect(link).toBeVisible()
    db.isAdmin = false
    await link.click()
    await expect(page).toHaveURL(/\/dashboard$/)
    await expect(link).toHaveCount(0)
    expect(db.adminRequests ?? []).toEqual([])
  })

  test('ошибка проверки прав оставляет админку закрытой', async ({ page, db }) => {
    await fakeSupabase(page, db)
    await page.route('**/rpc/is_admin*', (route) => route.fulfill({ status: 503, json: { message: 'unavailable' } }))
    await page.goto('admin')
    await expect(page).toHaveURL(/\/dashboard$/)
    await expect(page.locator('a[href$="/admin"]')).toHaveCount(0)
    expect(db.adminRequests ?? []).toEqual([])
  })

  test('админ видит пользователей и выдаёт Pro', async ({ page, db }) => {
    db.isAdmin = true
    db.adminUsers = [
      user({}),
      user({ id: 'u2', email: 'pro@example.com', plan: 'pro', effective_plan: 'pro', trades_month: 3, trades_total: 9 }),
      user({ id: 'u3', email: 'new@example.com', plan: 'pro_plus', effective_plan: 'pro_plus', plan_until: new Date(Date.now() + 5 * 86_400_000).toISOString(), plan_trial: true }),
    ]
    await fakeSupabase(page, db)
    // на телефоне админки нет в нижнем меню — ссылка внизу настроек
    await page.goto((page.viewportSize()?.width ?? 0) < 768 ? 'settings#account' : 'dashboard')
    await page.getByRole('link', { name: 'Админка' }).filter({ visible: true }).first().click()
    await expect(page.getByRole('heading', { name: 'Админка' })).toBeVisible()
    await expect(page.getByText('friend@example.com')).toBeVisible()
    await expect(page.getByText('Pro навсегда').first()).toBeVisible()
    // пробный период виден в списке
    await expect(page.getByText('пробный', { exact: true }).first()).toBeVisible()
    // по умолчанию выдаётся Pro Plus; можно выбрать Pro; сроки — 1 мес / 1 год / бессрочно
    await page.getByLabel('Какой тариф выдать').selectOption('pro')
    await page.getByRole('button', { name: '1 год' }).first().click()
    await expect(page.getByText('Готово: friend@example.com теперь на Pro.')).toBeVisible()
    const year = db.adminCalls?.[0] as { fn: string; body: { p_user: string; p_plan: string; p_until: string } }
    expect(year).toMatchObject({ fn: 'admin_set_plan', body: { p_user: 'u1', p_plan: 'pro' } })
    const days = (Date.parse(year.body.p_until) - Date.now()) / 86_400_000
    expect(days).toBeGreaterThan(360)
    expect(days).toBeLessThan(370)
    await page.getByRole('button', { name: '1 мес' }).first().click()
    const month = (Date.parse((db.adminCalls?.[1] as { body: { p_until: string } }).body.p_until) - Date.now()) / 86_400_000
    expect(month).toBeGreaterThan(27)
    expect(month).toBeLessThan(32)
    await page.getByLabel('Какой тариф выдать').selectOption('pro_plus')
    await page.getByRole('button', { name: 'бессрочно' }).first().click()
    expect(db.adminCalls?.[2]).toMatchObject({ fn: 'admin_set_plan', body: { p_user: 'u1', p_plan: 'pro_plus', p_until: null } })
    await page.getByRole('button', { name: 'Сбросить лимит' }).first().click()
    await expect(page.getByText('лимит friend@example.com в этом месяце сброшен')).toBeVisible()
    // выдать админку (с подтверждением — своим окном, не системным: аудит 04.12.2026)
    await page.getByRole('button', { name: 'Сделать админом' }).first().click()
    const ok = page.getByRole('dialog', { name: /Сделать friend@example\.com админом\?/ })
    await expect(ok).toBeVisible()
    await ok.getByRole('button', { name: 'Сделать админом' }).click()
    await expect(page.getByText('Готово: friend@example.com теперь админ.')).toBeVisible()
    expect(db.adminCalls?.find((c) => c.fn === 'admin_set_admin')).toMatchObject({ body: { p_user: 'u1', p_admin: true } })
  })
})

test('«Настройки → Подписка»: карточки как на главной, срок, «Купить» → окно оформления (оплата — скоро)', async ({ page, db }) => {
  db.usage = { plan: 'pro', trades_created: 3, trade_limit: null }
  await fakeSupabase(page, db)
  // телефон: вкладка настроек (тарифа в шапке нет); компьютер: пилюля тарифа у логотипа → окошко → «Подписка и оплата»
  const phone = (page.viewportSize()?.width ?? 0) < 768
  await page.goto(phone ? 'settings#plan' : 'dashboard')
  if (!phone) {
    await page.getByRole('button', { name: 'Тариф: Pro' }).click()
    await page.getByRole('dialog', { name: 'Тариф' }).getByRole('link', { name: 'Подписка и оплата' }).click()
  }
  await expect(page).toHaveURL(/\/settings#plan$/)
  await expect(page.getByRole('heading', { level: 2, name: 'Подписка' })).toBeVisible()
  const card = (id: string) => page.locator(`[data-plan="${id}"]`)
  for (const id of ['free', 'pro', 'pro_plus']) await expect(card(id)).toBeVisible()
  // срок по умолчанию — год: цена в месяц со скидкой 12 % и сумма за год
  await expect(card('pro_plus').locator('[data-price]')).toContainText(/16,75\s\$/)
  await expect(card('pro_plus').locator('[data-period-line]')).toContainText(/201\s\$ за 12 месяцев · экономия 27\s\$/)
  await page.getByRole('radiogroup', { name: 'Срок подписки' }).first().getByRole('radio', { name: /1 месяц/ }).click()
  await expect(card('pro').locator('[data-price]')).toHaveText(/^12\s\$/)
  await expect(card('pro').locator('[data-period-line]')).toContainText('оплата помесячно')
  // текущий тариф отмечен; у Basic — неактивная надпись; у Pro Plus — «Купить»
  await expect(card('pro').locator('[data-current]')).toContainText('Ваш тариф')
  await expect(card('free').getByText('Всегда бесплатно')).toBeVisible()
  if (!phone) await expect(page.getByText('Всё автоматически')).toBeVisible()
  await card('pro_plus').getByRole('button', { name: 'Купить' }).click()
  const dialog = page.getByRole('dialog', { name: 'Оформление подписки' })
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('Pro Plus')
  await expect(dialog).toContainText(/К оплате\s*19\s\$/)
  // срок можно поменять прямо в окне: 12 мес — 201 $, экономия 27 $
  await dialog.getByRole('radio', { name: /12 месяцев/ }).click()
  await expect(dialog).toContainText(/К оплате\s*201\s\$/)
  await expect(dialog).toContainText(/Экономия\s*27\s\$/)
  // оплаты на сайте ещё нет: кнопка неактивна, честно «скоро»; про администратора не пишем
  await expect(dialog.getByRole('button', { name: 'Перейти к оплате' })).toBeDisabled()
  await expect(dialog).toContainText('Оплата на сайте появится совсем скоро')
  await expect(page.getByText(/администратор/)).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
})

test('главная: гость видит страницу о сервисе с живым демо, вошедший — сразу дашборд', async ({ page, db }) => {
  await fakeSupabase(page, db, { signedIn: false })
  await page.goto('')
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Дневник сделок для фьючерсов')
  await expect(page.getByText('Реализованный PnL')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Тарифы' })).toBeVisible()
  await page.getByRole('link', { name: 'Войти' }).first().click()
  await expect(page).toHaveURL(/\/login$/)
})

test('главная для вошедшего — дашборд', async ({ page, db }) => {
  db.trades = Array.from({ length: 3 }, (_, i) => makeTrade(i))
  await fakeSupabase(page, db)
  await page.goto('')
  await expect(page).toHaveURL(/\/dashboard$/)
  await expect(page.getByText('Ключевые цифры', { exact: true })).toBeVisible()
})

test('/welcome — главная для гостя открывается и после входа, кнопка ведёт в дневник', async ({ page, db }) => {
  await fakeSupabase(page, db)
  await page.goto('welcome')
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Дневник сделок для фьючерсов')
  await page.getByRole('link', { name: 'Открыть дневник' }).click()
  await expect(page).toHaveURL(/\/dashboard$/)
})

test('первый вход: без сделок — пустая статистика и шаги; «Подключить биржу» ведёт к подключениям', async ({ page, db }) => {
  db.trades = []
  await fakeSupabase(page, db)
  await page.goto('dashboard')
  await expect(page.getByText('Начните за 2 минуты')).toBeVisible()
  await expect(page.getByText('Здесь появится ваша статистика')).toBeVisible()
  // депозит в профиле уже указан — шаг отмечен; выбирать период пока не из чего
  await expect(page.getByLabel('Готово')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Всё время' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Подключить биржу' }).click()
  await expect(page).toHaveURL(/import#connections$/)
})

test('первый вход: биржа подключена, сделок ещё нет — шаг отмечен и видно, что подключено', async ({ page, db }) => {
  db.trades = []
  db.connections = [{ id: 'c1', exchange: 'bybit', label: null, api_key: 'xxxx', last_sync_at: null, cursor_at: null, last_error: null, key_expires_at: null, created_at: '2026-11-01T00:00:00Z' }]
  await fakeSupabase(page, db)
  await page.goto('dashboard')
  await expect(page.getByText('Подключено: Bybit. Сделки появятся после синхронизации.')).toBeVisible()
  await expect(page.getByText('Шаг 3 из 3')).toBeVisible()
})

test('стартовый экран можно открыть и при сделках: ?welcome=1', async ({ page, db }) => {
  db.trades = Array.from({ length: 3 }, (_, i) => makeTrade(i))
  await fakeSupabase(page, db)
  await page.goto('dashboard?welcome=1')
  await expect(page.getByText('Начните за 2 минуты')).toBeVisible()
})

test('ключевые цифры: последние 10 сделок буквами W / L и счёт побед / поражений', async ({ page, db }) => {
  // makeTrade: каждая третья сделка (i % 3 === 0) — в минус; последние 10 из 12 — i = 2…11: 3 поражения (3, 6, 9)
  db.trades = Array.from({ length: 12 }, (_, i) => makeTrade(i))
  await fakeSupabase(page, db)
  await page.goto('dashboard')
  const form = page.locator('[data-shot="form"]')
  await expect(form.getByText('Последние 10 сделок')).toBeVisible()
  await expect(form.getByLabel('Победа')).toHaveCount(7)
  await expect(form.getByLabel('Поражение')).toHaveCount(3)
  // последняя сделка (i = 11) — победа, справа; первая из десяти (i = 2) — тоже победа, слева; подпись направления
  await expect(form.locator('li').last()).toHaveAttribute('aria-label', 'Победа')
  await expect(form.locator('li').nth(1)).toHaveAttribute('aria-label', 'Поражение') // i = 3
  await expect(form.getByText('старые → новые')).toBeVisible()
  // все 10 — в одну строку на любой ширине
  for (const width of [320, 390, 1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 })
    const tops = await form.locator('li').evaluateAll((els) => new Set(els.map((e) => Math.round(e.getBoundingClientRect().top))).size)
    expect(tops, `ширина ${width}`).toBe(1)
  }
})

test('палитра в «Настройки → Оформление» на Basic: три бесплатные, остальные под замком', async ({ page, db }) => {
  await fakeSupabase(page, db)
  await page.goto('settings#appearance')
  const strip = page.locator('[data-shot="palette"]')
  await expect(strip.getByRole('link', { name: 'Ещё 8 пар и своя — в Pro' })).toBeVisible()
  await expect(strip.getByRole('radio', { name: 'Зелёный и серый' })).toBeDisabled()
  await expect(strip.locator('[data-own-new]')).toBeDisabled()
  await expect(page.locator('html')).not.toHaveAttribute('data-palette', /.+/)
  await strip.getByRole('radio', { name: 'Бирюза и лосось' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-palette', 'teal_salmon')
  await expect.poll(() => db.palette).toBe('teal_salmon')
})

test('палитра на Pro: выбор в настройках сохраняется в профиле и ставится на страницу', async ({ page, db }) => {
  db.usage.plan = 'pro'
  await fakeSupabase(page, db)
  await page.goto('settings#appearance')
  const strip = page.locator('[data-shot="palette"]')
  await strip.getByRole('radio', { name: 'Зелёный и серый' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-palette', 'green_grey')
  await expect.poll(() => db.palette).toBe('green_grey')
  await expect(strip.getByRole('radio', { name: 'Зелёный и серый' })).toHaveAttribute('aria-checked', 'true')
})

test('тема: старый сохранённый выбор «тёмная» (cj-theme) больше не действует — открывается светлая', async ({ page, db }) => {
  await page.addInitScript(() => { try { localStorage.setItem('cj-theme', 'dark') } catch {} })
  await fakeSupabase(page, db, { signedIn: false })
  await page.goto('')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
})

test('«Данные и безопасность»: открывается без входа, ссылки с главной и из регистрации', async ({ page, db }) => {
  await fakeSupabase(page, db, { signedIn: false })
  await page.goto('')
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', 'https://d9zeen.github.io/CryptoJournal-Analys/og.png')
  await page.getByRole('contentinfo').getByRole('link', { name: 'Данные и безопасность' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Данные и безопасность' })).toBeVisible()
  await expect(page.getByText(/Supabase Vault/)).toBeVisible()
  await page.goto('register')
  await page.getByRole('link', { name: 'Данные и безопасность' }).click()
  await expect(page).toHaveURL(/\/privacy$/)
})

test('пробный Pro Plus: в окошке тарифа у логотипа — сколько дней осталось, за 2 дня — плашка на дашборде', async ({ page, db }) => {
  db.usage = { plan: 'pro_plus', trades_created: 3, trade_limit: null }
  db.planTrial = true
  db.planUntil = new Date(Date.now() + 1.5 * 86_400_000).toISOString()
  db.trades = [makeTrade(1, { pnl: 50 })]
  await fakeSupabase(page, db)
  await page.goto('dashboard')
  const banner = page.locator('[data-plan-ending]')
  await expect(banner).toContainText('Пробный Pro Plus закончится через 2 дня.')
  await expect(banner.getByRole('link', { name: 'Тарифы' })).toBeVisible()
  if ((page.viewportSize()?.width ?? 0) >= 1024) {
    // тариф — пилюля у логотипа; окошко показывает срок и три тарифа на выбор
    await page.getByRole('button', { name: 'Тариф: Pro Plus' }).click()
    const menu = page.getByRole('dialog', { name: 'Тариф' })
    await expect(menu.locator('[data-plan-term]')).toContainText('Pro Plus — пробный, осталось 2 дня')
    await expect(menu.getByText('Ваш тариф')).toBeVisible()
    await expect(menu.getByRole('link', { name: /^Pro 12\s\$/ })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden()
  }
})

test('Pro со сроком: «Pro до …», за 3 дня — плашка «Продлить»; раньше плашки нет', async ({ page, db }) => {
  db.usage = { plan: 'pro', trades_created: 3, trade_limit: null }
  db.planUntil = new Date(Date.now() + 10 * 86_400_000).toISOString()
  db.trades = [makeTrade(1, { pnl: 50 })]
  await fakeSupabase(page, db)
  await page.goto('settings#plan')
  // срок — у карточки текущего тарифа («Ваш тариф · до 22.12.2026»)
  await expect(page.locator('[data-plan="pro"] [data-current]')).toContainText(/до \d\d\.\d\d\.\d{4}/)
  await page.goto('dashboard')
  await expect(page.locator('[data-plan-ending]')).toHaveCount(0)
  db.planUntil = new Date(Date.now() + 2.5 * 86_400_000).toISOString()
  await page.reload()
  await expect(page.locator('[data-plan-ending]').getByRole('link', { name: 'Продлить' })).toBeVisible()
})

test('лимит Basic 50 сделок: строка с предложением тарифа на странице сделок', async ({ page, db }) => {
  db.usage = { plan: 'free', trades_created: 50, trade_limit: 50 }
  await fakeSupabase(page, db)
  await page.goto('trades')
  const line = page.locator('[data-upgrade]').filter({ hasText: 'Лимит Basic — 50 сделок в месяц' })
  await expect(line).toBeVisible()
  await expect(line.getByRole('link', { name: 'Тарифы' })).toBeVisible()
  await page.goto('trades/new')
  await expect(page.getByText('Лимит Basic исчерпан: 50 из 50 сделок в этом месяце.')).toBeVisible()
})

test('Basic: два скриншота на сделку, дальше — строка про Pro', async ({ page, db }) => {
  const shot = (n: number) => ({ id: `sh${n}`, trade_id: '00000000-0000-0000-0000-000000000001', path: `${'11111111-1111-1111-1111-111111111111'}/t/${n}.webp`, sort_order: n, created_at: '' })
  db.trades = [makeTrade(1, { trade_screenshots: [shot(1), shot(2)] })]
  await fakeSupabase(page, db)
  await page.goto('trades/00000000-0000-0000-0000-000000000001')
  await expect(page.getByText('Добавлено максимум для тарифа — 2 шт.')).toBeVisible()
  await expect(page.locator('[data-upgrade]').filter({ hasText: 'На Basic — 2 скриншота на сделку' })).toBeVisible()
})

test('кнопка «Сохранить сделку»: крутилка в круге → галочка → назад к сделкам', async ({ page, db }) => {
  await fakeSupabase(page, db)
  // ответ на сохранение — с задержкой, чтобы увидеть состояние «идёт сохранение»
  await page.route('https://fake.supabase.test/rest/v1/trades*', async (route) => {
    if (route.request().method() === 'POST') await new Promise((r) => setTimeout(r, 400))
    await route.fallback()
  })
  await page.goto('trades/new')
  await page.getByLabel('Пара').fill('BTCUSDT')
  await page.getByLabel('Цена входа').fill('60000')
  await page.getByLabel('Цена выхода').fill('61000')
  await page.getByLabel('Размер позиции, $').fill('600')
  const btn = page.getByRole('button', { name: 'Сохранить сделку' })
  await btn.click()
  const save = page.locator('button[data-state]').filter({ visible: true }) // на телефоне — в заголовке, на компьютере — в нижней полосе
  await expect(save).toHaveAttribute('data-state', 'busy')
  await expect(save).toHaveAttribute('data-state', 'done')
  await expect(save.getByText('Готово')).toBeAttached()
  await expect(page).toHaveURL(/\/trades$/)
})

test('кнопка «Сохранить сделку»: ошибка — кнопка возвращается, ошибка видна', async ({ page, db }) => {
  await fakeSupabase(page, db)
  await page.route('https://fake.supabase.test/rest/v1/trades*', async (route) => {
    if (route.request().method() === 'POST') return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ message: 'FREE_LIMIT_REACHED', code: 'P0001' }) })
    await route.fallback()
  })
  await page.goto('trades/new')
  await page.getByLabel('Пара').fill('BTCUSDT')
  await page.getByLabel('Цена входа').fill('60000')
  await page.getByLabel('Цена выхода').fill('61000')
  await page.getByLabel('Размер позиции, $').fill('600')
  await page.getByRole('button', { name: 'Сохранить сделку' }).click()
  await expect(page.getByRole('alert')).toContainText('Достигнут лимит Basic')
  await expect(page.locator('button[data-state]').filter({ visible: true })).toHaveAttribute('data-state', 'idle')
  await expect(page).toHaveURL(/\/trades\/new$/)
})

test('тарифы на главной: вперёд выходит карточка под мышкой, без мышки — Pro Plus', async ({ page, db, isMobile }) => {
  test.skip(isMobile, 'на телефоне карточки друг под другом, без наведения')
  await fakeSupabase(page, db, { signedIn: false })
  await page.goto('')
  const card = (id: string) => page.locator(`[data-plan="${id}"]`)
  await card('pro_plus').scrollIntoViewIfNeeded()
  await expect(card('pro_plus')).toHaveAttribute('data-pos', 'active')
  await expect(card('free')).toHaveAttribute('data-pos', 'before')
  await card('free').hover()
  await expect(card('free')).toHaveAttribute('data-pos', 'active')
  await expect(card('pro')).toHaveAttribute('data-pos', 'after')
  await expect(card('pro_plus')).toHaveAttribute('data-pos', 'after')
  // у карточки впереди — главная кнопка
  await expect(card('free').getByRole('link')).toHaveClass(/bg-primary/)
  await page.mouse.move(2, 2)
  await expect(card('pro_plus')).toHaveAttribute('data-pos', 'active')
  // срок подписки (30.11.2026): по умолчанию год — цена в месяц со скидкой и сумма за год; 1 месяц — полная цена; 3 месяца — сумма за 3
  const periods = page.getByRole('radiogroup', { name: 'Срок подписки' })
  await expect(periods.getByRole('radio', { name: /12 месяцев/ })).toHaveAttribute('aria-checked', 'true')
  await expect(card('pro_plus').locator('[data-price]')).toContainText(/16,75\s\$/)
  await expect(card('pro_plus').locator('[data-period-line]')).toContainText(/201\s\$ за 12 месяцев · экономия 27\s\$/)
  await periods.getByRole('radio', { name: /1 месяц/ }).click()
  await expect(card('pro_plus').locator('[data-price]')).toContainText(/19\s\$/)
  await expect(card('pro').locator('[data-period-line]')).toContainText('оплата помесячно')
  // стрелка вправо — следующий срок (3 месяца)
  await page.keyboard.press('ArrowRight')
  await expect(periods.getByRole('radio', { name: /3 месяца/ })).toHaveAttribute('aria-checked', 'true')
  await expect(card('pro').locator('[data-period-line]')).toContainText(/35\s\$ за 3 месяца · экономия 1\s\$/)
  // у Basic строка срока пустая, но той же высоты — карточки ровные
  await expect(card('free').locator('[data-period-line]')).toHaveText('\u00a0')
})

test('тарифы на главной: карточки не заезжают друг на друга ни на одной ширине и ни при каком наведении', async ({ page, db, isMobile }) => {
  test.skip(isMobile, 'на телефоне карточки друг под другом')
  await fakeSupabase(page, db, { signedIn: false })
  const ids = ['free', 'pro', 'pro_plus']
  for (const width of [800, 1024, 1300, 1440, 1920]) {
    await page.setViewportSize({ width, height: 1000 })
    await page.goto('')
    await page.locator('[data-plan="pro_plus"]').scrollIntoViewIfNeeded()
    for (const hover of [null, ...ids]) {
      if (hover) await page.locator(`[data-plan="${hover}"]`).hover()
      else await page.mouse.move(1, 1)
      await page.waitForTimeout(800) // переход 0.6s
      const boxes = await Promise.all(ids.map(async (id) => (await page.locator(`[data-plan="${id}"]`).boundingBox())!))
      for (let i = 0; i < 2; i++) {
        const gap = boxes[i + 1].x - (boxes[i].x + boxes[i].width)
        expect(gap, `ширина ${width}, мышка на ${hover ?? 'ничём'}: зазор между ${ids[i]} и ${ids[i + 1]}`).toBeGreaterThanOrEqual(8)
      }
    }
  }
})

test('«Биржи»: файл — одной строкой под сеткой, история — в панели, файл можно бросить в любое место', async ({ page, db }) => {
  db.imports = [{ id: 'i1', exchange: 'bybit', filename: 'Bybit-UTA-Perp-TradeHistory.csv', rows_total: 103, rows_imported: 95, rows_skipped: 8, created_at: '2026-11-05T19:14:00Z' }]
  await fakeSupabase(page, db)
  await page.goto('import')
  const line = page.locator('[data-file-line]')
  await expect(line).toContainText('Перетащите файл с любой биржи в любое место страницы или выберите')
  // старых блоков нет: «Где взять файл» — в панели биржи, история — по кнопке
  await expect(page.getByText('Где взять файл на бирже?')).toHaveCount(0)
  await expect(page.locator('[data-history]')).toHaveCount(0)
  await line.getByRole('button', { name: /История импортов/ }).click()
  const panel = page.getByRole('dialog', { name: 'История импортов' })
  await expect(panel).toContainText('Bybit-UTA-Perp-TradeHistory.csv')
  await expect(panel.getByRole('button', { name: 'Отменить' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  // файл тащат над страницей — рамка на весь экран
  const dt = await page.evaluateHandle(() => {
    const d = new DataTransfer()
    d.items.add(new File(['a'], 'x.csv', { type: 'text/csv' }))
    return d
  })
  await page.locator('[data-exchanges]').dispatchEvent('dragover', { dataTransfer: dt })
  await expect(page.locator('[data-drop-overlay]')).toBeVisible()
  await expect(page.locator('[data-drop-overlay]')).toContainText('Отпустите файл — биржу и колонки определим сами')
})

test('«Разбор»: Long / Short — вкладкой (в шапке сводки нет), строки-вывода нет, полоска PnL от середины', async ({ page, db }) => {
  db.listNames = ['Пробой уровня', 'Отбой', 'Вход без стопа', 'FOMO']
  db.trades = Array.from({ length: 12 }, (_, i) =>
    makeTrade(i, { setup_id: i % 2 ? 's1' : 's2', trade_mistakes: i % 3 === 0 ? [{ tag_id: 's3' }] : [] }),
  )
  await fakeSupabase(page, db)
  await page.goto('analysis')
  await expect(page.getByRole('tablist', { name: 'Разрез' })).toBeVisible()
  // сводки в шапке больше нет (владелец 01.12.2026) — Long / Short открывается вкладкой, в адресе ?tab=side
  await expect(page.locator('[data-shot="side-summary"]')).toHaveCount(0)
  await page.getByRole('tab', { name: /Long \/ Short/ }).click()
  await expect(page).toHaveURL(/\?tab=side$/)
  const table = page.locator('[data-shot="analysis-table"]')
  await expect(table.locator('tbody tr')).toHaveCount(2)
  await expect(table).toContainText('Long')
  await expect(table).toContainText('Short')
  // клик по строке — в ленте только сделки этого направления
  await table.locator('tbody tr', { hasText: 'Long' }).click()
  const longs = db.trades.filter((t) => t.side === 'long').length
  await expect(page.locator('[data-strip] [data-trade-card]')).toHaveCount(longs)
  await page.getByRole('tab', { name: /Сетапы/ }).click()
  // строку-вывод «Лучше всего работает… Дороже всего обходится…» владелец убрал 19.12.2026
  await expect(page.getByText(/Лучше всего работает|Дороже всего обходится/)).toHaveCount(0)
  // полоска: плюс — вправо от середины, минус — влево (на вкладке «Пары» есть и плюс, и минус)
  await page.getByRole('tab', { name: 'Пары' }).click()
  await expect(page.locator('[data-shot="analysis-table"] tbody [data-coin-chip="BTC"]')).toBeVisible()
  const bars = page.locator('[data-bar] i:last-child')
  const cls = await bars.evaluateAll((els) => els.map((e) => e.className))
  expect(cls.some((c) => c.includes('left-1/2') && c.includes('bg-up'))).toBe(true)
  expect(cls.some((c) => c.includes('right-1/2') && c.includes('bg-down'))).toBe(true)
})

test('настройки: «Светлая» первой, оплата не включена — «скоро» и дата пробного периода, удаление — красный контур', async ({ page, db }) => {
  db.planTrial = true
  db.planUntil = new Date(Date.now() + 5 * 86_400_000).toISOString()
  db.usage = { plan: 'pro_plus', trades_created: 3, trade_limit: null }
  await fakeSupabase(page, db)
  await page.goto('settings#appearance')
  const theme = page.getByRole('radiogroup', { name: 'Тема' })
  await expect(theme.getByRole('radio').first()).toHaveText('Светлая')
  await page.getByRole('tab', { name: 'Аккаунт' }).click()
  await page.getByRole('link', { name: 'Тарифы и оплата' }).click()
  await expect(page).toHaveURL(/\/settings#plan$/)
  // строки статуса над карточками нет (владелец 12.12.2026) — срок пробного у карточки текущего тарифа
  await expect(page.locator('[data-plan-status]')).toHaveCount(0)
  await expect(page.locator('[data-plan="pro_plus"] [data-current]')).toContainText('пробный')
  await expect(page.getByText(/владелец/)).toHaveCount(0)
  await page.getByRole('tab', { name: 'Аккаунт' }).click()
  const del = page.getByRole('button', { name: 'Удалить аккаунт' })
  await expect(del).toHaveClass(/border-down/)
  await expect(del).toHaveClass(/text-down/)
})

test('404: логотип, текст и кнопки «Статистика» / «На главную»', async ({ page, db }) => {
  await fakeSupabase(page, db)
  await page.goto('no-such-page')
  await expect(page.getByRole('heading', { name: 'Страница не найдена' })).toBeVisible()
  await expect(page.getByText('Такой страницы нет')).toBeVisible()
  await expect(page.getByRole('link', { name: 'На главную' })).toHaveAttribute('href', /\/welcome$/)
  await page.getByRole('link', { name: 'Статистика' }).click()
  await expect(page).toHaveURL(/\/dashboard$/)
})

test('404 для гостя: только «На главную»', async ({ page, db }) => {
  await fakeSupabase(page, db, { signedIn: false })
  await page.goto('no-such-page')
  await expect(page.getByRole('link', { name: 'Статистика' })).toHaveCount(0)
  await page.getByRole('link', { name: 'На главную' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Дневник сделок')
})

test('«Топ ошибок»: «Ср. убыток» и «Убытки» без колонки PnL, полоска справа налево', async ({ page, db, isMobile }) => {
  db.listNames = ['Пробой', 'Отбой', 'Вход без стопа', 'FOMO']
  // s3: три убыточные сделки −100, −200, −300 и одна прибыльная → убытки −600, ср. убыток −600 / 4 = −150; s4: одна −50
  db.trades = [
    makeTrade(0, { pnl: -100, trade_mistakes: [{ tag_id: 's3' }] }),
    makeTrade(1, { pnl: -200, trade_mistakes: [{ tag_id: 's3' }] }),
    makeTrade(2, { pnl: -300, trade_mistakes: [{ tag_id: 's3' }] }),
    makeTrade(3, { pnl: 80, trade_mistakes: [{ tag_id: 's3' }] }),
    makeTrade(4, { pnl: -50, trade_mistakes: [{ tag_id: 's4' }] }),
  ]
  await fakeSupabase(page, db)
  await page.goto('analysis')
  await page.getByRole('tab', { name: 'Ошибки' }).click()
  await expect(page).toHaveURL(/\?tab=mistakes$/)
  const card = page.getByRole('heading', { name: 'Ошибки' }).locator('..')
  await expect(card.locator('tbody tr')).toHaveCount(2)
  const heads = (await card.locator('thead th').filter({ visible: true }).allTextContents()).map((h) => h.replace(/[▲▼]/g, '').trim())
  expect(heads).toEqual(isMobile ? ['Название', 'Ср. убыток', 'Убытки'] : ['Название', 'Сделок', 'Ср. убыток', 'Убытки'])
  const first = card.locator('tbody tr').first()
  await expect(first).toContainText('Вход без стопа')
  await expect(first.locator('[data-money]').nth(0)).toHaveText(/−150,00\s\$/)
  await expect(first.locator('[data-money]').nth(1)).toHaveText(/−600,00\s\$/)
  // полоска: красная, от правого края; у самой дорогой ошибки — на всю ширину трека, у второй — 50 / 600
  const widths = await card.locator('[data-bar="loss"] i').evaluateAll((els) =>
    els.map((e) => {
      const r = e.getBoundingClientRect()
      const t = e.parentElement!.getBoundingClientRect()
      return { cls: e.className, share: Math.round((r.width / t.width) * 100), right: Math.round(t.right - r.right) }
    }),
  )
  expect(widths.map((w) => w.share)).toEqual([100, 8])
  expect(widths.every((w) => w.cls.includes('bg-down') && w.right === 0)).toBe(true)
  // в остальных вкладках — по-прежнему от середины
  await page.getByRole('tab', { name: 'Пары' }).click()
  await expect(page.locator('[data-bar="true"] i.bg-down.right-1\\/2').first()).toBeAttached()
})

test.describe('«Статистика»: сравнение с прошлым периодом, последние сделки, цвета «PnL по дням»', () => {
  const at = (d: string) => new Date(`${d}T12:00:00Z`).toISOString()
  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-11-12T12:00:00Z'))
  })

  test('«Месяц» с данными за октябрь — плашки «к октябрю» по смыслу', async ({ page, db }) => {
    // ноябрь: +300, −100 (PnL +200, винрейт 50 %, PF 3); октябрь: +100, −200, +50 (PnL −50, винрейт 67 %, PF 0,75)
    db.trades = [
      makeTrade(0, { entry_at: at('2026-11-03'), exit_at: at('2026-11-03'), pnl: 300 }),
      makeTrade(1, { entry_at: at('2026-11-05'), exit_at: at('2026-11-05'), pnl: -100 }),
      makeTrade(2, { entry_at: at('2026-10-06'), exit_at: at('2026-10-06'), pnl: 100 }),
      makeTrade(3, { entry_at: at('2026-10-08'), exit_at: at('2026-10-08'), pnl: -200 }),
      makeTrade(4, { entry_at: at('2026-10-10'), exit_at: at('2026-10-10'), pnl: 50 }),
    ]
    await fakeSupabase(page, db)
    await page.goto('dashboard')
    // «Всё время» — без сравнения
    await expect(page.getByText('Реализованный PnL')).toBeVisible()
    await expect(page.locator('[data-delta]')).toHaveCount(0)
    await page.getByRole('radio', { name: 'Месяц' }).click()
    const kpi = page.locator('[data-shot="kpi"]')
    await expect(kpi.locator('[data-delta]').first()).toHaveText(/▲\s*\+250\s\$ к октябрю/)
    await expect(kpi.locator('[data-delta]').nth(1)).toHaveText(/▼\s*−16,7 п\.п\. к октябрю/)
    await expect(kpi.locator('[data-delta]').nth(2)).toHaveText(/▲\s*было 0,75/)
    await expect(kpi.locator('[data-delta="up"]').first()).toHaveClass(/text-up/)
    await expect(kpi.locator('[data-delta="down"]').first()).toHaveClass(/text-down/)
    // «PnL по дням» (владелец 22.12.2026): суммы в шапке нет; плюс и минус — цвета палитры, как в календаре, а не цвет кнопок и серый
    const daily = page.locator('section, div').filter({ has: page.getByRole('heading', { name: 'PnL по дням', exact: true }) }).last()
    await expect(daily.getByText(/\+200,00/)).toHaveCount(0)
    const fills = () => page.locator('.recharts-bar-rectangle path').evaluateAll((els) => els.map((e) => e.getAttribute('fill')))
    await expect.poll(fills).toEqual(['var(--color-up)', 'var(--color-down)'])
  })

  test('нет сделок за прошлый период — сравнения нет', async ({ page, db }) => {
    db.trades = [makeTrade(0, { entry_at: at('2026-11-03'), exit_at: at('2026-11-03'), pnl: 300 })]
    await fakeSupabase(page, db)
    await page.goto('dashboard')
    await page.getByRole('radio', { name: 'Месяц' }).click()
    await expect(page.getByText('+300,00 $').first()).toBeVisible()
    await expect(page.locator('[data-delta]')).toHaveCount(0)
  })

  test('«Последние сделки» — 5 строк-ссылок, новые сверху, «Все сделки →»; винрейт дней — квадратики', async ({ page, db }) => {
    db.trades = Array.from({ length: 8 }, (_, i) => makeTrade(i))
    await fakeSupabase(page, db)
    await page.goto('dashboard')
    const recent = page.locator('[data-shot="recent"]')
    await expect(recent.locator('li')).toHaveCount(5)
    await expect(recent.locator('li a').first()).toHaveAttribute('href', /\/trades\/00000000-0000-0000-0000-000000000007$/)
    await expect(recent.getByRole('link', { name: 'Все сделки →' })).toHaveAttribute('href', /\/trades$/)
    await expect(page.locator('[data-shot="day-form"] li')).toHaveCount(7)
  })
})

test.describe('«Сделки»: быстрые фильтры, сортировка, «В сделке», массовые действия', () => {
  const at = (d: string, h: number) => new Date(`${d}T${String(h).padStart(2, '0')}:00:00Z`).toISOString()
  const seed = (db: { trades: Record<string, unknown>[]; listNames?: string[] }) => {
    db.listNames = ['Пробой', 'Отбой', 'FOMO']
    db.trades = [
      makeTrade(0, { pnl: 120, side: 'long', symbol: 'BTCUSDT', entry_at: at('2026-11-01', 10), exit_at: at('2026-11-01', 10).replace('10:00', '10:45') }),
      makeTrade(1, { pnl: -60, side: 'short', symbol: 'ETHUSDT', entry_at: at('2026-11-02', 9), exit_at: at('2026-11-02', 13).replace('13:00', '13:12') }),
      makeTrade(2, { pnl: 300, side: 'long', symbol: 'SOLUSDT', entry_at: at('2026-11-03', 8), exit_at: at('2026-11-06', 10) }),
      makeTrade(3, { pnl: -10, side: 'short', symbol: 'DOGEUSDT', entry_at: at('2026-11-04', 8), exit_at: at('2026-11-04', 9) }),
    ]
  }

  test('сортировка по PnL: клик по заголовку, повторный — обратный порядок, aria-sort', async ({ page, db, isMobile }) => {
    test.skip(isMobile, 'на телефоне — выбор «Сортировка» вместо заголовков')
    seed(db)
    await fakeSupabase(page, db)
    await page.goto('trades')
    const pnls = () => page.locator('tbody td[data-pnl]').allTextContents()
    // по умолчанию — дата, новые сверху
    await expect(page.locator('th[aria-sort="descending"]')).toContainText('Дата')
    await page.getByRole('button', { name: 'Сортировать: PnL' }).click()
    await expect(page.locator('th[aria-sort="descending"]')).toContainText('PnL')
    expect((await pnls()).map((x) => x.replace(/\s/g, ''))).toEqual(['+300,00$', '+120,00$', '−10,00$', '−60,00$'])
    await expect(page).toHaveURL(/sort=pnl&dir=desc/)
    await page.getByRole('button', { name: 'Сортировать: PnL' }).click()
    await expect(page.locator('th[aria-sort="ascending"]')).toContainText('PnL')
    expect((await pnls())[0].replace(/\s/g, '')).toBe('−60,00$')
    // «В сделке»: 45 мин, 4 ч 12 мин, 3 д 2 ч; колонки «Биржа» нет — биржа одна
    await expect(page.locator('td[data-duration]')).toHaveText(['4 ч 12 мин', '1 ч', '45 мин', '3 д 2 ч'])
    await expect(page.getByRole('columnheader', { name: 'Биржа' })).toHaveCount(0)
  })

  test('быстрые фильтры: Long и «Плюс» — в адресе, ссылка открывает тот же вид; «Фильтры» с числом', async ({ page, db }) => {
    seed(db)
    await fakeSupabase(page, db)
    await page.goto('trades')
    await page.getByRole('button', { name: 'Long', exact: true }).click()
    await expect(page).toHaveURL(/side=long/)
    await expect(page.getByText('Сделок: 2')).toBeVisible()
    await page.getByRole('button', { name: 'Плюс', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Плюс', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(page).toHaveURL(/side=long&result=win/)
    await expect(page.getByText('Сделок: 2')).toBeVisible()
    await page.getByRole('button', { name: 'Плюс', exact: true }).click()
    await page.getByRole('button', { name: 'Минус', exact: true }).click()
    await expect(page.getByText('Под фильтры ничего не подходит.')).toBeVisible()
    // ссылка с фильтрами открывает тот же вид, скрытые фильтры — с числом на кнопке
    await page.goto('trades?side=short&mistake=s3&q=eth')
    await expect(page.getByRole('button', { name: 'Short', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('searchbox', { name: 'Поиск по паре' })).toHaveValue('eth')
    await expect(page.getByRole('button', { name: /^Фильтры/ }).locator('[data-count]')).toHaveText('1')
  })

  test('вкладки рынка: Фьючерсы · Опционы, в адресе ?market=, рынок без сделок скрыт, по ссылке — понятный текст', async ({ page, db }) => {
    db.trades = [
      makeTrade(1),
      makeTrade(2, { market_type: 'inverse', symbol: 'BTCUSD' }),
      makeTrade(3, { market_type: 'option', symbol: 'BTC-26DEC26-100000-C', leverage: 1 }),
    ]
    await fakeSupabase(page, db)
    await page.goto('trades')
    const tabs = page.locator('[data-market-tabs]')
    // «Спот 0» не показываем (владелец 19.12.2026), «Все» — всегда
    await expect(tabs.getByRole('tab')).toHaveText(['Все3', 'Фьючерсы2', 'Опционы1'])
    await expect(tabs.getByRole('tab', { name: /Все/ })).toHaveAttribute('aria-selected', 'true')
    await tabs.getByRole('tab', { name: /Опционы/ }).click()
    await expect(page).toHaveURL(/market=option/)
    await expect(page.getByText('Сделок: 1')).toBeVisible()
    await expect(page.locator('[data-coin-chip="BTC"]').first()).toContainText('26DEC26 100000 C')
    // стрелкой — на соседнюю вкладку (по кругу: после последней — «Все»)
    await page.keyboard.press('ArrowRight')
    await expect(page).not.toHaveURL(/market=/)
    // ссылка на пустой рынок — вкладка видна, понятный текст
    await page.goto('trades?market=spot')
    await expect(tabs.getByRole('tab')).toHaveText(['Все3', 'Фьючерсы2', 'Опционы1', 'Спот0'])
    await expect(page.getByText('В разделе «Спот» за выбранный период сделок нет.')).toBeVisible()
    await page.getByRole('button', { name: 'Показать все рынки' }).click()
    await expect(page).not.toHaveURL(/market=/)
    // ссылка открывает ту же вкладку
    await page.goto('trades?market=futures')
    await expect(tabs.getByRole('tab', { name: /Фьючерсы/ })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByText('Сделок: 2')).toBeVisible()
  })

  test('«Разбор»: рынки с результатом и кривой — весь разбор только по выбранному рынку, вкладка разбора остаётся', async ({ page, db }) => {
    db.trades = [
      makeTrade(1, { pnl: 100 }),
      makeTrade(2, { market_type: 'inverse', symbol: 'BTCUSD', pnl: 50 }),
      makeTrade(3, { market_type: 'option', symbol: 'BTC-26DEC26-100000-C', leverage: 1, pnl: -30 }),
    ]
    await fakeSupabase(page, db)
    await page.goto('analysis?tab=pairs')
    // под заголовком — рынки, у каждого свой результат; «Спот» без сделок скрыт
    const tabs = page.locator('[data-market-tabs]')
    await expect(tabs.getByRole('tab')).toHaveCount(3)
    await expect(tabs.locator('[data-market=all] [data-money]')).toContainText(/\+120,00/)
    await expect(tabs.locator('[data-market=futures] [data-money]')).toContainText(/\+150,00/)
    await expect(tabs.locator('[data-market=option] [data-money]')).toContainText(/−30,00/)
    const [tb, hb] = [await tabs.boundingBox(), await page.getByRole('heading', { level: 1 }).boundingBox()]
    expect(tb!.y).toBeGreaterThanOrEqual(hb!.y + hb!.height)
    expect(Math.abs(tb!.x - hb!.x)).toBeLessThanOrEqual(1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await expect(page.locator('[data-row]')).toHaveCount(3)
    await tabs.getByRole('tab', { name: /Опционы/ }).click()
    await expect(page).toHaveURL(/market=option/)
    await expect(page).toHaveURL(/tab=pairs/)
    await expect(page.locator('[data-row]')).toHaveCount(1)
    await expect(page.locator('[data-row]').first()).toContainText('26DEC26 100000 C')
    // стрелкой — к соседнему рынку
    await page.keyboard.press('ArrowLeft')
    await expect(tabs.getByRole('tab', { name: /Фьючерсы/ })).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('[data-row]')).toHaveCount(2)
    await page.goto('analysis?tab=pairs&market=spot')
    await expect(tabs.getByRole('tab', { name: /Спот/ })).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('[data-market-empty]')).toContainText('В разделе «Спот» за выбранный период сделок нет.')
    await page.getByRole('button', { name: 'Показать все рынки' }).click()
    await expect(page).not.toHaveURL(/market=/)
    await expect(page.locator('[data-row]')).toHaveCount(3)
  })

  test('«Разбор»: один рынок — полосы рынков нет; период — словами в заголовке, список с мышью и клавиатурой', async ({ page, db }) => {
    db.trades = [makeTrade(1), makeTrade(2)]
    await fakeSupabase(page, db)
    await page.goto('analysis')
    await expect(page.locator('[data-row]').first()).toBeVisible()
    await expect(page.locator('[data-market-tabs]')).toHaveCount(0)
    const period = page.locator('[data-period]')
    await expect(period).toHaveText('за всё время')
    await period.click()
    const menu = page.getByRole('menu', { name: 'Период' })
    await expect(menu.getByRole('menuitemradio')).toHaveText(['Неделя', 'Месяц', 'Всё время', 'Свой диапазон'])
    await expect(menu.getByRole('menuitemradio', { name: 'Всё время' })).toBeFocused()
    const box = (await menu.boundingBox())!
    expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width)
    // Esc закрывает и возвращает фокус; выбор с клавиатуры меняет слова в заголовке
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
    await expect(period).toBeFocused()
    await page.keyboard.press('Enter')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('Enter')
    await expect(period).toHaveText('за месяц')
    // свой диапазон — тот же календарь, что в «Статистике»
    await period.click()
    await menu.getByRole('menuitemradio', { name: 'Свой диапазон' }).click()
    const dates = page.getByRole('dialog', { name: 'Свой диапазон' })
    await dates.getByRole('button', { name: 'Прошлый месяц' }).click()
    if (await dates.isVisible()) await dates.getByRole('button', { name: 'Применить' }).click()
    await expect(dates).toHaveCount(0)
    await expect(period).toHaveAttribute('data-period', 'custom')
  })

  test('поиск по паре: быстрый набор не теряет буквы, в адрес — после паузы', async ({ page, db }) => {
    seed(db)
    await fakeSupabase(page, db)
    await page.goto('trades')
    const box = page.getByRole('searchbox', { name: 'Поиск по паре' })
    await box.click()
    await page.keyboard.type('superlongmeme', { delay: 20 })
    await expect(box).toHaveValue('superlongmeme')
    await expect(page).toHaveURL(/q=superlongmeme/)
    await expect(box).toHaveValue('superlongmeme')
    // стёрли и набрали снова — тоже без потерь; «назад» в адресе подхватывается полем
    await box.fill('')
    await page.keyboard.type('ethusdt', { delay: 15 })
    await expect(page).toHaveURL(/q=ethusdt/)
    await expect(box).toHaveValue('ethusdt')
  })

  test('массовые действия: назначить сетап выбранным и удалить с подтверждением', async ({ page, db }) => {
    seed(db)
    await page.clock.install()
    await fakeSupabase(page, db)
    await page.goto('trades')
    await page.getByRole('checkbox', { name: /Выбрать сделку BTCUSDT/ }).check()
    await page.getByRole('checkbox', { name: /Выбрать сделку SOLUSDT/ }).check()
    const bar = page.getByRole('region', { name: 'Выбрано: 2' })
    await expect(bar).toBeVisible()
    await bar.getByRole('combobox', { name: 'Назначить сетап' }).selectOption({ label: 'FOMO' })
    await bar.getByRole('button', { name: 'Назначить' }).click()
    await expect(page.getByText('Сетап назначен: 2')).toBeVisible()
    const patch = db.tradeWrites!.find((w) => w.method === 'PATCH')!
    expect(patch.body).toEqual({ setup_id: 's3' })
    expect(patch.ids.sort()).toEqual(['00000000-0000-0000-0000-000000000000', '00000000-0000-0000-0000-000000000002'])
    // удалить: окно подтверждения (не confirm()), «Отмена» ничего не трогает
    await page.getByRole('checkbox', { name: /Выбрать сделку ETHUSDT/ }).check()
    await page.getByRole('region', { name: 'Выбрано: 1' }).getByRole('button', { name: 'Удалить' }).click()
    const dialog = page.getByRole('dialog', { name: 'Удалить сделки?' })
    await expect(dialog).toContainText('Будет удалено сделок: 1')
    await dialog.getByRole('button', { name: 'Отмена' }).click()
    expect(db.tradeWrites!.some((w) => w.method === 'DELETE')).toBe(false)
    await page.getByRole('region', { name: 'Выбрано: 1' }).getByRole('button', { name: 'Удалить' }).click()
    await dialog.getByRole('button', { name: 'Удалить 1' }).click()
    await expect(page.getByText('Удалено: ETH/USDT')).toBeVisible()
    await page.clock.fastForward(10_500)
    await expect.poll(() => db.tradeWrites?.find((w) => w.method === 'DELETE')?.ids).toEqual(['00000000-0000-0000-0000-000000000001'])
    await expect(page.getByText('Сделок: 3')).toBeVisible()
  })

  test('две биржи — колонка «Биржа» есть', async ({ page, db, isMobile }) => {
    test.skip(isMobile, 'на телефоне биржа — в подписи карточки')
    seed(db)
    db.trades[1].exchange = 'okx'
    await fakeSupabase(page, db)
    await page.goto('trades')
    await expect(page.getByRole('columnheader', { name: 'Биржа' })).toBeVisible()
  })
})

test.describe('«Разбор»: вкладки, «Итого», сортировка', () => {
  const at = (iso: string) => new Date(iso).toISOString()
  const seed = (db: { trades: Record<string, unknown>[]; listNames?: string[] }) => {
    db.listNames = ['Пробой', 'Отбой']
    db.trades = [
      // Москва (часовой пояс профиля): 03:30 → 03–06, 05:10 → 03–06, 23:00 → 21–24
      makeTrade(0, { pnl: 100, symbol: 'BTCUSDT', setup_id: 's1', leverage: 2, entry_at: at('2026-11-01T00:30:00Z'), exit_at: at('2026-11-01T01:30:00Z') }),
      makeTrade(1, { pnl: -40, symbol: 'ETHUSDT', setup_id: 's1', leverage: 8, entry_at: at('2026-11-01T02:10:00Z'), exit_at: at('2026-11-01T03:10:00Z') }),
      makeTrade(2, { pnl: 60, symbol: 'ETHUSDT', setup_id: 's2', leverage: 50, entry_at: at('2026-11-01T20:00:00Z'), exit_at: at('2026-11-01T21:00:00Z') }),
    ]
  }

  test('вкладка в адресе, строка «Итого», сортировка по винрейту', async ({ page, db, isMobile }) => {
    seed(db)
    await fakeSupabase(page, db)
    await page.goto('analysis')
    await page.getByRole('tab', { name: 'Пары' }).click()
    await expect(page).toHaveURL(/\?tab=pairs$/)
    await expect(page.getByRole('tab', { name: 'Пары' })).toHaveAttribute('aria-selected', 'true')
    const table = page.locator('[data-shot="analysis-table"]')
    // по умолчанию — по PnL: BTC (+100) выше ETH (+20)
    await expect(table.locator('tbody tr').first().locator('[data-coin-chip="BTC"]')).toBeVisible()
    await expect(table.locator('tfoot tr[data-total]')).toContainText('Итого')
    await expect(table.locator('tfoot [data-money]')).toHaveText(/\+120,00\s\$/)
    await table.getByRole('button', { name: 'Сортировать: Винрейт' }).click()
    await expect(table.locator('th[aria-sort="descending"]')).toContainText('Винрейт')
    await expect(table.locator('tbody tr').first().locator('[data-coin-chip="BTC"]')).toBeVisible()
    await table.getByRole('button', { name: 'Сортировать: Винрейт' }).click()
    await expect(table.locator('tbody tr').first().locator('[data-coin-chip="ETH"]')).toBeVisible()
    if (!isMobile) {
      await table.getByRole('button', { name: 'Сортировать: Сделок' }).click()
      await expect(table.locator('tbody tr').first().locator('[data-coin-chip="ETH"]')).toBeVisible()
    }
    // ссылка с вкладкой открывает её же
    await page.goto('analysis?tab=emotions')
    await expect(page.getByRole('tab', { name: 'Эмоции' })).toHaveAttribute('aria-selected', 'true')
  })

  test('лента сделок над таблицей: клик по строке оставляет её сделки, карточка ведёт на сделку', async ({ page, db }) => {
    seed(db)
    await fakeSupabase(page, db)
    await page.goto('analysis?tab=pairs')
    const strip = page.locator('[data-strip]')
    await expect(strip.locator('[data-trade-card]')).toHaveCount(3)
    await page.locator('[data-row="ETHUSDT"]').click()
    await expect(page.locator('[data-row="ETHUSDT"]')).toHaveAttribute('aria-selected', 'true')
    await expect(strip.locator('[data-trade-card]')).toHaveCount(2)
    await expect(page.locator('[data-shot="group-trades"] h2')).toContainText('ETHUSDT')
    // повторный клик — снова все сделки
    await page.locator('[data-row="ETHUSDT"]').click()
    await expect(strip.locator('[data-trade-card]')).toHaveCount(3)
    await strip.locator('[data-trade-card]').first().click()
    await expect(page).toHaveURL(/\/trades\/00000000-0000-0000-0000-00000000000\d$/)
  })

  test('все сделки «Без сетапа»: вместо таблицы из одной строки — объяснение и кнопка', async ({ page, db }) => {
    seed(db)
    db.trades.forEach((tr) => (tr.setup_id = null))
    await fakeSupabase(page, db)
    await page.goto('analysis')
    await expect(page.locator('[data-shot="analysis-empty"]')).toContainText('Сделки ещё не разделены по сетапам')
    await expect(page.locator('[data-shot="analysis-table"]')).toHaveCount(0)
    await expect(page.locator('[data-strip] [data-trade-card]')).toHaveCount(3)
    await page.getByRole('button', { name: 'Назначить сетап списком' }).click()
    await expect(page).toHaveURL(/\/trades$/)
  })

  test('вкладки — капсулой: Сетапы, Ошибки, Пары, Эмоции, Long / Short; старые ссылки на «Время суток» и «Плечо» открывают Сетапы', async ({ page, db }) => {
    seed(db)
    await fakeSupabase(page, db)
    await page.goto('analysis')
    const tabs = page.locator('[data-shot="analysis-tabs"]').getByRole('tab')
    await expect(tabs).toHaveCount(5)
    // у вкладки — число групп: «Пары 2» (BTCUSDT, ETHUSDT)
    if ((page.viewportSize()?.width ?? 0) >= 640) await expect(page.getByRole('tab', { name: /Пары/ })).toContainText('2')
    // все пять помещаются без прокрутки (и на телефоне)
    expect(await page.locator('[data-shot="analysis-tabs"]').evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
    for (const old of ['time', 'leverage']) {
      await page.goto(`analysis?tab=${old}`)
      await expect(page.getByRole('tab', { name: /Сетапы/ })).toHaveAttribute('aria-selected', 'true')
    }
    // капсула по центру страницы (±4px)
    const box = (await page.locator('[data-shot="analysis-tabs"]').boundingBox())!
    const vw = page.viewportSize()!.width
    if (box.width < vw - 40) expect(Math.abs(box.x + box.width / 2 - vw / 2)).toBeLessThan(40)
  })
})

test('верхнее меню — капсула строго по центру на любой ширине от планшета; активный пункт отмечен, подписи — с 1280px (у админа — с 1536px)', async ({ page, db }) => {
  test.skip((page.viewportSize()?.width ?? 0) < 768, 'на телефоне — нижнее меню')
  db.isAdmin = true
  await fakeSupabase(page, db)
  await page.goto('calendar')
  const capsule = page.locator('[data-shot="nav-capsule"]')
  await expect(capsule).toBeVisible()
  await expect(page.locator('aside')).toHaveCount(0) // левой колонки больше нет
  for (const width of [768, 820, 1024, 1280, 1440, 1536, 1920]) {
    await page.setViewportSize({ width, height: 900 })
    const box = (await capsule.boundingBox())!
    expect(Math.abs(box.x + box.width / 2 - width / 2), `ширина ${width}`).toBeLessThanOrEqual(2)
    // ничего не наезжает: капсула целиком внутри экрана, правый блок — правее капсулы
    const right = (await page.locator('[data-shot="topnav"]').getByRole('button', { name: 'Выйти' }).boundingBox())!
    expect(right.x, `ширина ${width}`).toBeGreaterThan(box.x + box.width)
    const label = capsule.getByRole('link', { name: 'Календарь' })
    await expect(label).toHaveAttribute('aria-current', 'page')
    // с 1280px — подпись, раньше — только значок (подпись — всплывающая при наведении);
    // у админа пунктов на один больше — подписи с 1536px, иначе капсула закрывала пилюлю тарифа (аудит 04.12.2026)
    const caption = label.locator('span:not([role=tooltip])', { hasText: 'Календарь' })
    if (width >= 1536) {
      await expect(caption).toBeVisible()
      await expect(label.locator('svg')).toBeHidden()
    } else {
      await expect(label.locator('svg')).toBeVisible()
      await expect(caption).toBeHidden()
    }
  }
  await capsule.getByRole('link', { name: 'Сделки' }).click()
  await expect(page).toHaveURL(/\/trades$/)
  // «Подписки» в меню нет (владелец 12.12.2026: «слишком много плашек») — она в «Настройки → Подписка»; старый адрес /plans ведёт туда
  const names = await capsule.getByRole('link').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))
  expect(names.slice(names.indexOf('Биржи'), names.indexOf('Биржи') + 2)).toEqual(['Биржи', 'Настройки'])
  expect(names).not.toContain('Подписка')
  await page.goto('plans')
  await expect(page).toHaveURL(/\/settings#plan$/)
  await expect(page.getByRole('tab', { name: 'Аккаунт' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('[data-plan="pro_plus"]')).toBeVisible()
})

test.describe('скриншот графика из буфера обмена', () => {
  /** картинка в настоящий буфер — как после «Копировать» в TradingView или Ножницах */
  const copyImage = (page: import('@playwright/test').Page) =>
    page.evaluate(async () => {
      const c = document.createElement('canvas')
      c.width = 64
      c.height = 40
      c.getContext('2d')!.fillRect(0, 0, 64, 40)
      const blob: Blob = await new Promise((r) => c.toBlob((b) => r(b!), 'image/png'))
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
    })

  test.beforeEach(async ({ context, isMobile }) => {
    test.skip(isMobile, 'Ctrl+V и чтение буфера — на компьютере')
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  })

  test('Ctrl+V в любом месте формы добавляет скриншот', async ({ page, db }) => {
    await fakeSupabase(page, db)
    await page.goto('trades/new')
    await expect(page.locator('[data-shot="screenshot-drop"]')).toContainText('вставить скриншот')
    await copyImage(page)
    await page.locator('body').click({ position: { x: 5, y: 300 } })
    await page.keyboard.press('Control+V')
    await expect(page.getByText('новый')).toBeVisible()
  })

  test('кнопка «Вставить из буфера»: есть картинка — добавляет, нет — подсказывает', async ({ page, db }) => {
    await fakeSupabase(page, db)
    await page.goto('trades/new')
    await page.evaluate(() => navigator.clipboard.writeText('не картинка'))
    await page.getByRole('button', { name: 'Вставить из буфера' }).click()
    await expect(page.getByRole('main').getByRole('status')).toContainText('В буфере нет картинки')
    await copyImage(page)
    await page.getByRole('button', { name: 'Вставить из буфера' }).click()
    await expect(page.getByText('новый')).toBeVisible()
    await expect(page.getByRole('main').getByRole('status')).toHaveCount(0)
  })
})

test('сделка из файла: у плеча подсказка «в файле биржи плеча нет», у ручной — нет', async ({ page, db }) => {
  db.trades = [makeTrade(1, { source: 'import', leverage: 1 }), makeTrade(2, { source: 'manual', leverage: 1 })]
  await fakeSupabase(page, db)
  await page.goto(`trades/${db.trades[0].id}`)
  await page.getByRole('button', { name: 'Изменить', exact: true }).click()
  await expect(page.getByText('В файле биржи плеча нет')).toBeVisible()
  await page.goto(`trades/${db.trades[1].id}`)
  await page.getByRole('button', { name: 'Изменить', exact: true }).click()
  await expect(page.getByLabel('Плечо')).toBeVisible()
  await expect(page.getByText('В файле биржи плеча нет')).toHaveCount(0)
})

test('язык писем: вошедший сменил язык на английский — он запоминается в аккаунте', async ({ page, db }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await fakeSupabase(page, db)
  await page.goto('dashboard')
  // сайт на русском, а в аккаунте языка ещё нет — записывает ru
  await expect.poll(() => db.authCalls?.filter((c) => c.path === '/auth/v1/user').map((c) => (c.body as { data?: { lang?: string } }).data?.lang)).toContain('ru')
  await page.getByRole('radio', { name: 'EN' }).first().click()
  await expect.poll(() => db.authCalls?.filter((c) => c.path === '/auth/v1/user').map((c) => (c.body as { data?: { lang?: string } }).data?.lang)).toContain('en')
})

test('логотип — живой глаз: рисуется, двигается, засыпает без мыши и просыпается от движения', async ({ page, db }) => {
  await page.clock.install()
  await page.setViewportSize({ width: 1440, height: 900 })
  await fakeSupabase(page, db)
  await page.goto('dashboard')
  const eye = page.locator('[data-shot="topnav"] canvas:visible')
  await expect(eye).toHaveCount(1)
  await expect(eye).toHaveAttribute('aria-hidden', 'true')
  // порог 0,4 — сколько белка видно, зависит от взгляда: зрачок сбоку закрывает его сильнее
  // светлые точки на значке: белок и блик (веко — цветное, у спящего глаза их нет)
  const bright = () =>
    eye.evaluate((c: HTMLCanvasElement) => {
      const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data
      let n = 0
      for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 0 && Math.min(d[i], d[i + 1], d[i + 2]) > 150) n++
      return n
    })
  // глаз моргает в случайный момент (0,26 с), и один кадр может попасть на моргание — «открыт» меряем по самому яркому из четырёх кадров
  const brightest = async () => {
    let best = 0
    for (let i = 0; i < 4; i++) {
      best = Math.max(best, await bright())
      await page.clock.runFor(120)
    }
    return best
  }
  await page.mouse.move(700, 500)
  await page.clock.runFor(800)
  const open = await brightest()
  expect(open).toBeGreaterThan(20)
  const a = await eye.evaluate((c: HTMLCanvasElement) => c.toDataURL())
  await page.clock.runFor(300)
  expect(await eye.evaluate((c: HTMLCanvasElement) => c.toDataURL())).not.toBe(a)
  // мышь стоит больше 5 с — веко закрыто; на сенсорном экране глаз не засыпает
  const touch = await page.evaluate(() => window.matchMedia('(hover: none)').matches)
  await page.clock.runFor(7000)
  if (touch) expect(await brightest()).toBeGreaterThan(open * 0.4)
  else expect(await bright()).toBeLessThan(open / 5)
  // шевельнули — открылся
  await page.mouse.move(300, 600)
  await page.clock.runFor(800)
  expect(await brightest()).toBeGreaterThan(open * 0.4)
})

test('логотип-глаз при «уменьшить движение» в системе работает как обычно (владелец 06.12.2026: у человека с выключенными анимациями Windows глаз «стоял»)', async ({ page, db, isMobile }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1440, height: 900 })
  await fakeSupabase(page, db)
  await page.goto('dashboard')
  const eye = page.locator('canvas[aria-hidden]:visible').first()
  await expect(eye).toBeVisible()
  const snap = () => eye.evaluate((c: HTMLCanvasElement) => c.toDataURL())
  // без курсора: смотрит по сторонам, зрачок дышит — кадры меняются сами
  await page.waitForTimeout(800)
  const a = await snap()
  await page.waitForTimeout(400)
  expect(await snap()).not.toBe(a)
  if (isMobile) return
  // и следит за курсором
  await page.mouse.move(0, 450, { steps: 4 })
  await page.waitForTimeout(500)
  const left = await snap()
  await page.mouse.move(1439, 450, { steps: 4 })
  await page.waitForTimeout(500)
  expect(await snap()).not.toBe(left)
})

// логотип (сброс пароля) и большой глаз входа — он управляемый (auth/WatchingEye); уже 1024px дневника рядом нет, и движется только глаз
for (const path of ['reset-password', 'login']) test(`глаз на /${path}: вне экрана цикл кадров стоит, появился — снова рисует (аудит 04.12.2026)`, async ({ page, db }) => {
  // считаем вызовы requestAnimationFrame: кроме глаза на этих страницах ничего не анимируется
  if ((page.viewportSize()?.width ?? 0) > 1000) await page.setViewportSize({ width: 1000, height: 900 })
  await page.addInitScript(() => {
    const w = window as unknown as { __raf: number }
    w.__raf = 0
    const orig = window.requestAnimationFrame.bind(window)
    window.requestAnimationFrame = (cb) => {
      w.__raf++
      return orig(cb)
    }
  })
  await fakeSupabase(page, db, { signedIn: false })
  await page.goto(path)
  const eyes = page.locator('canvas[aria-hidden]')
  await expect(eyes.first()).toBeVisible()
  const rafs = async (ms: number) => {
    const a = await page.evaluate(() => (window as unknown as { __raf: number }).__raf)
    await page.mouse.move(100 + Math.random() * 200, 200)
    await page.waitForTimeout(ms)
    return (await page.evaluate(() => (window as unknown as { __raf: number }).__raf)) - a
  }
  expect(await rafs(800)).toBeGreaterThan(10)
  // глаз убрали с экрана — кадров нет, даже когда мышь двигается
  await eyes.evaluateAll((els) => els.forEach((e) => ((e as HTMLElement).style.display = 'none')))
  await page.waitForTimeout(200)
  expect(await rafs(800)).toBeLessThan(3)
  // вернули — снова рисует
  await eyes.evaluateAll((els) => els.forEach((e) => ((e as HTMLElement).style.display = '')))
  await page.waitForTimeout(200)
  expect(await rafs(800)).toBeGreaterThan(10)
  // большой глаз не засыпает, но без дела рисует реже (15 кадров/с), а не 60
  if (path !== 'login') return
  await page.waitForTimeout(5600)
  const before = await page.evaluate(() => (window as unknown as { __raf: number }).__raf)
  await page.waitForTimeout(1000)
  expect((await page.evaluate(() => (window as unknown as { __raf: number }).__raf)) - before).toBeLessThan(25)
})
