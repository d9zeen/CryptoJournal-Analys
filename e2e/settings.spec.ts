/**
 * Настройки (владелец 28.11.2026): «Обзор + разделы», «Торговля» (0028), «Скрыть суммы», дневной лимит убытка.
 */
import { test, expect, fakeSupabase, makeTrade } from './fixtures'

test('обзор: плитки со статусом разделов, 2FA выключена — предупреждение, плитка открывает раздел', async ({ page, db }) => {
  db.usage = { plan: 'free', trades_created: 45, trade_limit: 50 }
  await fakeSupabase(page, db)
  await page.goto('settings')
  const tile = (k: string) => page.locator(`[data-settings-tile="${k}"]`)
  await expect(tile('trading')).toContainText('Риск на сделку не задан')
  await expect(tile('security')).toContainText('Двухфакторная защита выключена')
  await expect(tile('security')).toHaveAttribute('data-warn', 'true')
  await expect(tile('plan')).toContainText('Сделок в этом месяце: 45 из 50')
  await expect(tile('plan')).toHaveAttribute('data-warn', 'true') // 45 из 50 — почти лимит
  await expect(tile('profile')).toContainText('Депозит 5 000,00 $')
  await expect(tile('lists')).toContainText('1 сетап')
  await tile('trading').click()
  await expect(page).toHaveURL(/\/settings#trading$/)
  await expect(page.getByRole('tab', { name: 'Торговля' })).toHaveAttribute('aria-selected', 'true')
  // на телефоне на «Обзоре» полосы вкладок нет (там плитки), в разделе — есть, первая — «Обзор»
  await expect(page.getByRole('tab', { name: 'Обзор' })).toBeVisible()
  await page.getByRole('tab', { name: 'Обзор' }).click()
  await expect(page).toHaveURL(/\/settings$/)
  await expect(tile('trading')).toBeVisible()
})

test('торговля: риск в % от депозита, комиссии, биржа и плечо — сохраняются; «Отмена» возвращает', async ({ page, db }) => {
  await fakeSupabase(page, db)
  await page.goto('settings#trading')
  const save = page.getByRole('button', { name: 'Сохранить' })
  await expect(save).toBeDisabled()
  await page.getByLabel('Риск на сделку, %').fill('1')
  await expect(page.getByText('= 50,00 $ при депозите 5 000,00 $')).toBeVisible()
  await page.getByLabel('Дневной лимит убытка, %').fill('3')
  await expect(page.getByText('= 150,00 $ при депозите 5 000,00 $')).toBeVisible()
  await page.getByLabel('Maker (лимитный ордер), %').fill('0,02')
  await page.getByLabel('Taker (по рынку), %').fill('0,055')
  await expect(page.locator('[data-fee-example]')).toContainText('1,10 $')
  await page.getByRole('radiogroup', { name: 'Обычно вход' }).getByRole('radio', { name: 'Лимиткой' }).click()
  await expect(page.locator('[data-fee-example]')).toContainText('0,75 $') // 0,02 + 0,055 = 0,075 %
  await page.getByLabel('Биржа по умолчанию').selectOption('okx')
  await page.getByLabel('Плечо по умолчанию').fill('10')
  // ошибка: комиссия больше 5 %
  await page.getByLabel('Taker (по рынку), %').fill('9')
  await save.click()
  await expect(page.getByText('Комиссия — от 0 до 5 %.')).toBeVisible()
  await page.getByLabel('Taker (по рынку), %').fill('0,055')
  await save.click()
  await expect(page.getByText('Сохранено')).toBeVisible()
  expect(db.profilePatches?.at(-1)).toMatchObject({
    risk_unit: 'pct', risk_per_trade: 1, daily_loss_limit: 3, fee_maker: 0.02, fee_taker: 0.055, fee_entry: 'maker', fee_exit: 'taker', default_exchange: 'okx', default_leverage: 10,
  })
  // плитка обзора показывает новое
  await page.getByRole('tab', { name: 'Обзор' }).click()
  await expect(page.locator('[data-settings-tile="trading"]')).toContainText('Риск 1 % на сделку (50,00 $)')
  await expect(page.locator('[data-settings-tile="trading"]')).toContainText('лимит дня 150,00 $')
})

test('торговля: в долларах — поле в $, подсказки про депозит нет', async ({ page, db }) => {
  await fakeSupabase(page, db)
  await page.goto('settings#trading')
  await page.getByRole('radiogroup', { name: 'Считать' }).getByRole('radio', { name: 'В долларах' }).click()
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
  await page.goto('settings')
  await page.locator('[data-hide-amounts] label').click() // как человек: по самому переключателю
  await expect(page.locator('[data-hide-amounts]').getByRole('switch')).toBeChecked()
  await page.goto('trades')
  await expect(page.getByText('••••').first()).toBeVisible()
  const text = await page.locator('main').innerText()
  expect(text).not.toMatch(/\d,\d\d\s?\$/) // ни одной суммы вида 61,00 $
  await page.goto('settings#appearance')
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

test('поддержка: Telegram-бот и почта — в «Настройки → Обзор» и в подвале главной', async ({ page, db }) => {
  await fakeSupabase(page, db)
  await page.goto('settings')
  const box = page.locator('[data-settings-support]')
  await expect(box.getByRole('link', { name: /Telegram/ })).toHaveAttribute('href', 'https://t.me/Hexeei_Bot?start=ru')
  await expect(box.locator('[data-support-email]')).toHaveAttribute('href', 'mailto:cryptohex.support@gmail.com')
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
  test.skip((page.viewportSize()?.width ?? 0) < 768, 'на телефоне поддержка — в «Настройки → Обзор»')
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
