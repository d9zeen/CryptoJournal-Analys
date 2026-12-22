/**
 * Настройки (владелец 28.11.2026): три вкладки (21–22.12.2026), «Торговля» (0028, 0039), «Скрыть суммы», дневной лимит убытка.
 */
import { test, expect, fakeSupabase, makeTrade } from './fixtures'

test('три вкладки: без адреса — «Торговля», клик и стрелки меняют адрес, старые адреса ведут на новые места', async ({ page, db }) => {
  await fakeSupabase(page, db)
  await page.goto('settings')
  const tab = (name: string) => page.getByRole('tab', { name })
  await expect(page.getByRole('tab')).toHaveText(['Торговля', 'Оформление', 'Аккаунт'])
  await expect(tab('Торговля')).toHaveAttribute('aria-selected', 'true')
  await tab('Оформление').click()
  await expect(page).toHaveURL(/\/settings#look$/)
  await expect(page.locator('[data-tag-chips="setups"] li').first()).toBeVisible()
  await page.keyboard.press('ArrowRight')
  await expect(page).toHaveURL(/\/settings#account$/)
  await expect(tab('Аккаунт')).toBeFocused()
  for (const [old, name] of [['overview', 'Торговля'], ['profile', 'Аккаунт'], ['security', 'Аккаунт'], ['data', 'Аккаунт'], ['plan', 'Аккаунт'], ['appearance', 'Оформление'], ['lists', 'Оформление'], ['tags', 'Оформление']]) {
    await page.goto(`settings#${old}`)
    await expect(tab(name), old).toHaveAttribute('aria-selected', 'true')
  }
})

test('аккаунт: тариф, «Тарифы и оплата» и обратно, часовой пояс сохраняется сразу', async ({ page, db }) => {
  db.usage = { plan: 'free', trades_created: 45, trade_limit: 50 }
  await fakeSupabase(page, db)
  await page.goto('settings#account')
  const plan = page.locator('[data-settings-block="plan"]')
  await expect(plan).toContainText('Basic')
  await expect(plan).not.toContainText('Сделок в этом месяце') // счётчиков у подписки нет (владелец 22.12.2026)
  await expect(page.locator('[data-mfa="off"]')).toContainText('Выключена')
  await plan.getByRole('link', { name: 'Тарифы и оплата' }).click()
  await expect(page.locator('[data-plan="pro"]')).toBeVisible()
  await page.getByRole('link', { name: '← Аккаунт' }).click()
  await expect(page).toHaveURL(/\/settings#account$/)
  await page.getByLabel('Часовой пояс').selectOption('Europe/Berlin')
  await expect(page.getByText('Сохранено')).toBeVisible()
  expect(db.profilePatches?.at(-1)).toEqual({ timezone: 'Europe/Berlin' })
})

test('теги: добавить, переименовать, скрыть, вернуть, удалить — прямо в плашках', async ({ page, db }) => {
  db.lists = { setups: [{ id: 'a', name: 'Пробой', archived: false }, { id: 'b', name: 'Ретест', archived: false }] }
  await fakeSupabase(page, db)
  await page.goto('settings#tags')
  const row = page.locator('[data-tag-chips="setups"]')
  const names = () => db.lists!.setups.map((x) => `${x.name}${x.archived ? ' (скрыт)' : ''}`)
  // Enter добавляет и оставляет поле для следующего
  await row.getByRole('button', { name: 'Добавить: Сетапы' }).click()
  const add = row.getByLabel('Новое название: Сетапы')
  await expect(add).toBeFocused()
  await add.fill('Отбой')
  await add.press('Enter')
  await expect(row.locator('[data-tag]')).toHaveText(['Пробой', 'Ретест', 'Отбой'])
  await expect(add).toHaveValue('')
  await add.press('Escape')
  await expect(row.locator('[data-tag="new"]')).toBeFocused()
  // переименовать; Esc — без изменений
  await row.getByRole('button', { name: 'Пробой, изменить' }).click()
  await row.getByLabel('Переименовать').fill('Не то')
  await page.keyboard.press('Escape')
  await expect(row.locator('[data-tag="a"]')).toHaveText('Пробой')
  await row.locator('[data-tag="a"]').click()
  await row.getByLabel('Переименовать').fill('Пробой уровня')
  await page.keyboard.press('Enter')
  await expect(row.locator('[data-tag="a"]')).toHaveText('Пробой уровня')
  // скрыть — уходит в конец, вернуть — на место
  await row.locator('[data-tag="a"]').click()
  await row.getByRole('button', { name: 'Скрыть' }).click()
  await expect(row.getByRole('button', { name: 'Пробой уровня, скрыт, изменить' })).toBeVisible()
  expect(names()).toContain('Пробой уровня (скрыт)')
  await row.locator('[data-tag="a"]').click()
  await row.getByRole('button', { name: 'Вернуть' }).click()
  await expect(row.getByRole('button', { name: 'Пробой уровня, изменить' })).toBeVisible()
  // удалить — только после подтверждения
  await row.locator('[data-tag="b"]').click()
  await row.getByRole('button', { name: 'Удалить' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Удалить' }).click()
  await expect(row.locator('[data-tag="b"]')).toHaveCount(0)
  expect(names()).toEqual(['Пробой уровня', 'Отбой'])
})

test('карта тарифа: в светлой теме белая, в тёмной — тёмная', async ({ page, db }) => {
  db.usage = { plan: 'pro_plus', trades_created: 3, trade_limit: null }
  await fakeSupabase(page, db)
  await page.goto('settings#account')
  const bg = () => page.locator('[data-plan-pass="paid"]').evaluate((el) => getComputedStyle(el).backgroundColor)
  for (const [theme, want] of [['light', 'rgb(255, 255, 255)'], ['dark', 'rgb(11, 13, 18)']] as const) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme)
    expect(await bg()).toBe(want)
  }
})

test('подписка: что предлагаем на каждом тарифе; «Купить» — сразу окно покупки с этим тарифом', async ({ page, db }) => {
  await fakeSupabase(page, db)
  const offers = page.locator('[data-offer]')
  const month = new Date(Date.now() + 20 * 86_400_000).toISOString()
  for (const [plan, until, trial, want] of [
    ['free', null, false, ['pro:Купить', 'pro_plus:Купить']],
    ['pro_plus', month, true, ['pro:Купить', 'pro_plus:Купить']],
    ['pro', month, false, ['pro:Продлить', 'pro_plus:Купить']],
    ['pro', null, false, ['pro_plus:Купить']],
    ['pro_plus', month, false, ['pro_plus:Продлить']],
    ['pro_plus', null, false, []],
  ] as const) {
    db.usage = { plan, trades_created: 3, trade_limit: plan === 'free' ? 50 : null }
    db.planUntil = until
    db.planTrial = trial
    await page.goto('dashboard')
    await page.goto('settings#account')
    await expect(page.locator('[data-settings-block="plan"]')).toContainText({ free: 'Basic', pro: 'Pro', pro_plus: 'Pro Plus' }[plan])
    await expect(page.locator('[data-plan-pass]')).toHaveAttribute('data-plan-pass', plan === 'free' ? 'basic' : 'paid')
    await expect(offers, `${plan} ${until} ${trial}`).toHaveCount(want.length)
    expect(await offers.evaluateAll((els) => els.map((e) => `${(e as HTMLElement).dataset.offer}:${e.querySelector('a')!.textContent}`))).toEqual(want)
  }
  db.usage = { plan: 'free', trades_created: 3, trade_limit: 50 }
  await page.goto('dashboard')
  await page.goto('settings#account')
  await expect(page.locator('[data-offer="pro_plus"]')).toContainText('16,75 $')
  await page.getByRole('link', { name: 'Купить Pro Plus' }).click()
  const dlg = page.getByRole('dialog', { name: 'Оформление подписки' })
  await expect(dlg).toContainText('Pro Plus')
})

test('торговля: риск в % от депозита, комиссии, биржа и плечо — сохраняются; «Отмена» возвращает', async ({ page, db }) => {
  await fakeSupabase(page, db)
  await page.goto('settings#trading')
  const save = page.getByRole('button', { name: 'Сохранить' })
  await expect(save).toBeDisabled()
  await page.getByLabel('Риск на сделку, %').fill('1')
  await expect(page.getByText('50,00 $ от депозита', { exact: true })).toBeVisible()
  await page.getByLabel('Убыток за день, %').fill('3')
  await expect(page.getByText('150,00 $ от депозита')).toBeVisible()
  await page.getByLabel('Лимитный ордер, %').fill('0,02')
  await page.getByLabel('Ордер по рынку, %').fill('0,055')
  await expect(page.locator('[data-fee-example]')).toContainText('1,10 $')
  await page.getByRole('radiogroup', { name: 'Обычно вхожу' }).getByRole('radio', { name: 'Лимиткой' }).click()
  await expect(page.locator('[data-fee-example]')).toContainText('0,75 $') // 0,02 + 0,055 = 0,075 %
  await page.getByLabel('Биржа').selectOption('okx')
  await page.getByLabel('Плечо', { exact: true }).fill('10')
  await page.getByLabel('Убыток на сделку, %').fill('2')
  await page.getByLabel('Плечо не больше').fill('20')
  await page.getByLabel('Стоп от цены входа, %').fill('2')
  await page.getByLabel('Тейк от цены входа, %').fill('4')
  await page.getByLabel('Безубыток, ± $').fill('5')
  await expect(page.getByText('Сделки от −5,00 $ до +5,00 $ не считаются ни плюсом, ни минусом')).toBeVisible()
  // ошибка: комиссия больше 5 %
  await page.getByLabel('Ордер по рынку, %').fill('9')
  await save.click()
  await expect(page.getByText('Комиссия — от 0 до 5 %.')).toBeVisible()
  await page.getByLabel('Ордер по рынку, %').fill('0,055')
  await save.click()
  await expect(page.getByText('Сохранено')).toBeVisible()
  expect(db.profilePatches?.at(-1)).toMatchObject({
    risk_unit: 'pct', risk_per_trade: 1, daily_loss_limit: 3, fee_maker: 0.02, fee_taker: 0.055, fee_entry: 'maker', fee_exit: 'taker', default_exchange: 'okx', default_leverage: 10,
    max_loss_per_trade: 2, max_leverage: 20, default_stop_pct: 2, default_take_pct: 4, breakeven_usd: 5, starting_balance: 5000,
  })
  // «Отмена» возвращает сохранённое
  await page.getByLabel('Стартовый депозит, $').fill('777')
  await page.getByRole('button', { name: 'Отмена' }).click()
  await expect(page.getByLabel('Стартовый депозит, $')).toHaveValue('5000')
  await expect(save).toBeDisabled()
})

test('торговля: в долларах — поле в $, подсказки про депозит нет', async ({ page, db }) => {
  await fakeSupabase(page, db)
  await page.goto('settings#trading')
  await page.getByRole('radiogroup', { name: 'Считать в процентах или долларах' }).getByRole('radio', { name: '$' }).click()
  await expect(page.getByLabel('Риск на сделку, $')).toBeVisible()
  await expect(page.locator('[data-need-deposit]')).toHaveCount(0)
})

test('новая сделка: биржа, плечо и комиссия из настроек; без стопа R — от риска', async ({ page, db }) => {
  db.trading = { risk_unit: 'usd', risk_per_trade: 50, fee_taker: 0.055, fee_maker: 0.02, default_exchange: 'okx', default_leverage: 10 }
  await fakeSupabase(page, db)
  await page.goto('trades/new')
  await expect(page.getByLabel('Биржа')).toHaveValue('okx')
  await expect(page.getByLabel('Плечо')).toHaveValue('10')
  await page.getByLabel('Пара').fill('BTCUSDT')
  await page.getByLabel('Цена входа').fill('100')
  await page.getByLabel('Цена выхода').fill('110')
  await page.getByLabel('Размер позиции, $').fill('1000')
  await expect(page.getByText('Пусто — 1,10 $ по ставке из настроек (0,11 %)')).toBeVisible()
  await expect(page.getByText('+98,90 $')).toBeVisible() // 100 − 1,10
  await page.getByRole('button', { name: 'Сохранить сделку' }).click()
  await expect(page).toHaveURL(/\/trades$/)
  const sent = db.inserted.find((x) => x.table === 'trades')!.body as Record<string, unknown>
  expect(sent).toMatchObject({ exchange: 'okx', leverage: 10, fee: 1.1, pnl: 98.9, r_multiple: null }) // R от риска в базу не пишем
})

test('сделки без стопа получают R от риска на сделку', async ({ page, db }) => {
  db.trading = { risk_unit: 'usd', risk_per_trade: 50 }
  db.trades = [makeTrade(1, { stop_loss: null, r_multiple: null, pnl: 100 })]
  await fakeSupabase(page, db)
  await page.goto('trades')
  await expect(page.getByText('+2,00R').first()).toBeVisible()
})

test('«Скрыть суммы»: доллары — точки, проценты остаются; выключил — вернулись', async ({ page, db }) => {
  db.trades = Array.from({ length: 6 }, (_, i) => makeTrade(i))
  await fakeSupabase(page, db)
  await page.goto('settings#look')
  await page.locator('[data-hide-amounts] label').click() // как человек: по самому переключателю
  await expect(page.locator('[data-hide-amounts]').getByRole('switch')).toBeChecked()
  await page.goto('trades')
  await expect(page.getByText('••••').first()).toBeVisible()
  const text = await page.locator('main').innerText()
  expect(text).not.toMatch(/\d,\d\d\s?\$/) // ни одной суммы вида 61,00 $
  await page.goto('settings#look')
  await expect(page.getByRole('switch', { name: 'Скрыть суммы' })).toBeChecked()
  await page.locator('label').filter({ has: page.getByRole('switch', { name: 'Скрыть суммы' }) }).click()
  await page.goto('trades')
  await expect(page.getByText('••••')).toHaveCount(0)
})

test('дневной лимит убытка: напоминание вверху страниц, «Скрыть до завтра»', async ({ page, db }) => {
  db.trading = { risk_unit: 'usd', daily_loss_limit: 150 }
  const now = Date.now()
  db.trades = [
    makeTrade(1, { entry_at: new Date(now - 20 * 60_000).toISOString(), exit_at: new Date(now - 15 * 60_000).toISOString(), pnl: -120 }),
    makeTrade(2, { entry_at: new Date(now - 10 * 60_000).toISOString(), exit_at: new Date(now - 5 * 60_000).toISOString(), pnl: -80 }),
  ]
  // тест не должен падать около полуночи по Москве: обе сделки — в один день по поясу профиля
  const msk = (ms: number) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Europe/Moscow' })
  test.skip(msk(now - 15 * 60_000) !== msk(now), 'около полуночи по Москве')
  await fakeSupabase(page, db)
  await page.goto('dashboard')
  const banner = page.locator('[data-loss-limit]')
  await expect(banner).toContainText('Дневной лимит убытка достигнут')
  await expect(banner).toContainText('−200,00 $')
  await expect(banner).toContainText('150,00 $')
  await banner.getByRole('button', { name: 'Скрыть до завтра' }).click()
  await expect(banner).toHaveCount(0)
  await page.goto('trades')
  await expect(page.locator('[data-loss-limit]')).toHaveCount(0)
})

test('без лимита напоминания нет', async ({ page, db }) => {
  db.trades = [makeTrade(1, { exit_at: new Date().toISOString(), pnl: -5000 })]
  await fakeSupabase(page, db)
  await page.goto('dashboard')
  await expect(page.getByRole('heading', { name: 'Статистика' })).toBeVisible()
  await expect(page.locator('[data-loss-limit]')).toHaveCount(0)
})

test('поддержка и выход: на телефоне — внизу «Аккаунта»; почта — и в подвале главной', async ({ page, db }) => {
  await fakeSupabase(page, db)
  await page.goto('settings#account')
  const box = page.locator('[data-settings-phone]')
  if ((page.viewportSize()?.width ?? 0) < 768) {
    await expect(box.getByRole('link', { name: /Telegram/ })).toHaveAttribute('href', 'https://t.me/Hexeei_Bot?start=ru')
    await expect(box.locator('[data-support-email]')).toHaveAttribute('href', 'mailto:cryptohex.support@gmail.com')
    await expect(box.getByRole('button', { name: 'Выйти' })).toBeVisible()
  } else await expect(box).toBeHidden()
  await page.goto('welcome')
  await expect(page.locator('footer [data-support-email]')).toHaveText('cryptohex.support@gmail.com')
})

test('«Поддержка» в капсуле: капсула не наезжает на логотип / тариф слева и кнопки справа ни на одной ширине (обычный и админ, ru / en)', async ({ page, db }) => {
  test.skip(test.info().project.name !== 'desktop')
  for (const admin of [false, true]) {
    db.isAdmin = admin
    await fakeSupabase(page, db)
    for (const lang of ['ru', 'en']) {
      await page.addInitScript((l) => localStorage.setItem('cj-lang', l), lang)
      await page.goto('dashboard')
      await expect(page.locator('[data-shot="nav-capsule"] [data-support-menu]')).toBeVisible()
      for (const w of [768, 900, 1024, 1279, 1280, 1366, 1440, 1535, 1536, 1719, 1720, 1920]) {
        await page.setViewportSize({ width: w, height: 600 })
        // раскладка после смены ширины — через два кадра
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
        const gaps = await page.evaluate(() => {
          const [l, c, r] = Array.from(document.querySelector('[data-shot="topnav"] > div')!.children) as HTMLElement[]
          const edge = (el: HTMLElement, side: 'left' | 'right') => {
            const xs = (Array.from(el.children) as HTMLElement[]).map((k) => k.getBoundingClientRect()).filter((q) => q.width > 0).map((q) => q[side])
            return side === 'right' ? Math.max(...xs) : Math.min(...xs)
          }
          const cb = c.getBoundingClientRect()
          return { left: cb.left - edge(l, 'right'), right: edge(r, 'left') - cb.right }
        })
        expect(gaps.left, `${admin ? 'админ' : 'обычный'} ${lang} ${w}px слева`).toBeGreaterThanOrEqual(4)
        expect(gaps.right, `${admin ? 'админ' : 'обычный'} ${lang} ${w}px справа`).toBeGreaterThanOrEqual(4)
      }
    }
  }
})

test('окошко «Поддержка»: надпись в верхней полосе и в шапке главной — Telegram и «Написать письмо» сразу новым письмом', async ({ page, db }) => {
  test.skip((page.viewportSize()?.width ?? 0) < 768, 'на телефоне поддержка — в «Настройки → Аккаунт»')
  await fakeSupabase(page, db)
  await page.goto('dashboard')
  const btn = page.locator('[data-shot="nav-capsule"] [data-support-menu]')
  // надпись, а не значок (владелец 09.12.2026)
  await expect(btn).toHaveText('Поддержка')
  await btn.click()
  const panel = page.locator('[data-support-panel]')
  await expect(panel).toBeVisible()
  await expect(panel).toContainText('Чем помочь?')
  await expect(panel.locator('[data-support-telegram]')).toHaveAttribute('href', 'https://t.me/Hexeei_Bot?start=ru')
  // письмо: сразу новое, с темой и id аккаунта; кнопки «Копировать» нет
  const mail = panel.locator('[data-support-email]')
  const href = (await mail.getAttribute('href')) ?? ''
  expect(href.startsWith('mailto:cryptohex.support@gmail.com?subject=') || href.startsWith('https://mail.google.com/mail/?view=cm')).toBe(true)
  expect(decodeURIComponent(href)).toContain('Вопрос по CryptoHex')
  expect(decodeURIComponent(href)).toContain('ID аккаунта:')
  await expect(panel.locator('[data-support-copy]')).toHaveCount(0)
  await expect(panel.locator('[data-support-address]')).toHaveText('cryptohex.support@gmail.com')
  // Esc — закрыть, фокус обратно на кнопку
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  await expect(btn).toBeFocused()
  // шапка главной — то же окошко
  await page.goto('welcome')
  await page.locator('header [data-support-menu]:visible').click()
  await expect(page.locator('[data-support-panel] [data-support-email]')).toContainText('Написать письмо')
})

test('главная на телефоне: меню второй строкой, «Поддержка» видна и открывает бота на языке сайта', async ({ page, db }) => {
  test.skip((page.viewportSize()?.width ?? 0) >= 768, 'шире 768px меню — в шапке одной строкой')
  await fakeSupabase(page, db)
  await page.goto('welcome')
  const row = page.locator('[data-mobile-nav]')
  await expect(row).toBeVisible()
  await row.locator('[data-support-menu]').click()
  const panel = page.locator('[data-support-panel]')
  await expect(panel).toBeVisible()
  await expect(panel.locator('[data-support-telegram]')).toHaveAttribute('href', 'https://t.me/Hexeei_Bot?start=ru')
  // окошко целиком в окне — не обрезано справа
  const box = (await panel.boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width)
})

test('новая сделка: стоп и тейк в % от входа из настроек, следуют за ценой и стороной, пока не поправил руками', async ({ page, db }) => {
  db.trading = { default_stop_pct: 2, default_take_pct: 4 }
  await fakeSupabase(page, db)
  await page.goto('trades/new')
  const stop = page.getByLabel('Стоп-лосс')
  const take = page.getByLabel('Тейк-профит')
  await expect(stop).toHaveValue('')
  await page.getByLabel('Цена входа').fill('100')
  await expect(stop).toHaveValue('98')
  await expect(take).toHaveValue('104')
  await page.getByRole('radio', { name: 'Short' }).click()
  await expect(stop).toHaveValue('102')
  await expect(take).toHaveValue('96')
  await stop.fill('101')
  await page.getByLabel('Цена входа').fill('200')
  await expect(stop).toHaveValue('101') // руками — не трогаем
  await expect(take).toHaveValue('192')
})

test('безубыток и правила риска: сделка в безубыток не в «Плюс», нарушившие отмечены в списке', async ({ page, db }) => {
  db.trading = { risk_unit: 'usd', max_loss_per_trade: 50, max_leverage: 10, breakeven_usd: 5 }
  db.trades = [
    makeTrade(1, { pnl: 3, leverage: 5 }),
    makeTrade(2, { pnl: 80, leverage: 5 }),
    makeTrade(3, { pnl: -90, leverage: 5 }),
    makeTrade(4, { pnl: 20, leverage: 25 }),
  ]
  await fakeSupabase(page, db)
  await page.goto('trades')
  const badges = page.locator('[data-rule-break]')
  await expect(badges).toHaveCount(2)
  await expect(badges.filter({ hasText: 'Большой убыток' })).toHaveCount(1)
  await expect(badges.filter({ hasText: 'Большое плечо' })).toHaveCount(1)
  await page.goto('trades?result=win')
  await expect(page.getByText('+80,00 $').first()).toBeVisible()
  await expect(page.locator('main').getByText('+3,00 $', { exact: true })).toHaveCount(0)
  await page.goto(`trades/${db.trades[2].id}`)
  await expect(page.locator('[data-rule-break]')).toHaveText('Убыток больше вашего правила: не больше 50,00 $ на сделку.')
})

test('комиссия к старым сделкам: сначала сохранить ставки, потом число сделок в вопросе, потом меняем', async ({ page, db }) => {
  db.trades = [makeTrade(1, { fee: 0 }), makeTrade(2, { fee: 0 }), makeTrade(3, { fee: 2 })]
  await fakeSupabase(page, db)
  await page.goto('settings#trading')
  const add = page.getByRole('button', { name: 'Добавить в старые сделки' })
  const msg = page.locator('[data-old-fees]')
  await add.click()
  await expect(msg).toHaveText('Сначала укажите и сохраните ставки.')
  await page.getByLabel('Ордер по рынку, %').fill('0,055')
  await add.click()
  await expect(msg).toHaveText('Сначала сохраните изменения.')
  expect(db.feeCalls ?? []).toEqual([])
  await page.getByRole('button', { name: 'Сохранить' }).click()
  await expect(page.getByText('Сохранено')).toBeVisible()
  await add.click()
  const dlg = page.getByRole('dialog', { name: 'Добавить комиссию в 2 сделки?' })
  await expect(dlg).toContainText('0,11 %')
  await dlg.getByRole('button', { name: 'Отмена' }).click()
  expect(db.feeCalls).toEqual([true])
  await add.click()
  await dlg.getByRole('button', { name: 'Добавить комиссию' }).click()
  await expect(msg).toHaveText('Готово: 2 сделки.')
  expect(db.feeCalls).toEqual([true, true, false])
})

test('«Начать с нуля»: только после слова «удалить»; сделки удалены, аккаунт на месте', async ({ page, db }) => {
  db.trades = [makeTrade(1), makeTrade(2)]
  await fakeSupabase(page, db)
  await page.goto('settings#account')
  const row = page.locator('[data-danger="reset"]')
  await row.getByRole('button', { name: 'Очистить все сделки' }).click()
  const go = row.getByRole('button', { name: 'Удалить все сделки' })
  await expect(go).toBeDisabled()
  await row.getByRole('textbox').fill('удали')
  await expect(go).toBeDisabled()
  expect(db.trades).toHaveLength(2)
  await row.getByRole('textbox').fill('Удалить')
  await go.click()
  await expect(row).toContainText('Готово, сделок больше нет.')
  expect(db.trades).toHaveLength(0)
  expect((db.authCalls ?? []).filter((c) => c.path.includes('delete_my_account'))).toEqual([]) // аккаунт не трогали
  await expect(page).toHaveURL(/\/settings#account$/)
})

test('настройки: на 2560 каждая вкладка — на один экран, на 390 вкладки помещаются в строку и ничего не вылезает вбок', async ({ page, db }) => {
  test.skip(test.info().project.name !== 'desktop')
  db.usage = { plan: 'pro_plus', trades_created: 3, trade_limit: null }
  await fakeSupabase(page, db)
  for (const [w, h] of [[2560, 1308], [390, 844], [360, 740]]) {
    await page.setViewportSize({ width: w, height: h })
    for (const tab of ['trading', 'look', 'account']) {
      await page.goto(`settings#${tab}`)
      await expect(page.locator('[data-settings-block]').first()).toBeVisible()
      const size = await page.evaluate(() => {
        const list = document.querySelector('[role="tablist"]')!
        return { w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight, cut: list.scrollWidth - list.clientWidth }
      })
      expect(size.w, `${tab} ${w}`).toBeLessThanOrEqual(w)
      expect(size.cut, `вкладки ${w}`).toBeLessThanOrEqual(1)
      if (w === 2560) expect(size.h, `${tab} ${w}`).toBeLessThanOrEqual(h)
    }
  }
})

test('«Выйти» — только на этом устройстве, «Выйти везде» — на всех', async ({ page, db }, info) => {
  test.skip(info.project.name !== 'desktop', 'кнопка «Выйти» в верхней полосе — от 768px')
  await fakeSupabase(page, db)
  await page.goto('dashboard')
  await page.locator('[data-shot="topnav"]').getByRole('button', { name: 'Выйти' }).click()
  await expect(page).not.toHaveURL(/dashboard/)
  expect((db.authCalls ?? []).filter((c) => c.path.startsWith('/auth/v1/logout')).map((c) => c.path)).toEqual(['/auth/v1/logout?scope=local'])
})
