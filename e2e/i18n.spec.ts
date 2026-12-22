// Языки сайта: английский по умолчанию, русский — по переключателю; выбор запоминается
import { test, expect, fakeSupabase, makeTrade } from './fixtures'

test.describe('язык по умолчанию — английский', () => {
  // язык не выбран: сайт открывается так, как его видит новый человек
  test.use({ lang: null })

  test('главная, вход и регистрация на английском, <html lang="en">', async ({ page, db }) => {
    await fakeSupabase(page, db, { signedIn: false })
    await page.goto('')
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Trading journal')
    await expect(page.getByRole('heading', { name: 'Pricing', level: 2 })).toBeVisible()
    await page.goto('login')
    await expect(page.getByRole('heading', { name: 'Log in' })).toBeVisible()
    await page.goto('register')
    await expect(page.getByRole('button', { name: 'Create account' })).toBeVisible()
  })

  test('переключатель EN | RU: русский на главной, выбор сохраняется после перезагрузки', async ({ page, db }) => {
    await fakeSupabase(page, db, { signedIn: false })
    await page.goto('')
    const group = page.getByRole('radiogroup', { name: 'Language' })
    await expect(group.getByRole('radio', { name: /^en$/i })).toHaveAttribute('aria-checked', 'true')
    await group.getByRole('radio', { name: /^ru$/i }).click()
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Дневник сделок')
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru')
    await page.reload()
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Дневник сделок')
    await expect(page.getByRole('radiogroup', { name: 'Язык' }).getByRole('radio', { name: /^ru$/i })).toHaveAttribute('aria-checked', 'true')
    // и обратно — одним нажатием
    await page.getByRole('radiogroup', { name: 'Язык' }).getByRole('radio', { name: /^en$/i }).click()
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Trading journal')
  })

  test('словари и шрифты — только языка сайта: второй словарь грузится при переключении, шрифты первого экрана предзагружены (аудит 04.12.2026)', async ({ page, db }) => {
    const dicts: string[] = []
    page.on('request', (r) => {
      const m = /\/assets\/(en|ru)-[\w-]+\.js$/.exec(r.url())
      if (m) dicts.push(m[1])
    })
    await fakeSupabase(page, db, { signedIn: false })
    await page.goto('')
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Trading journal')
    expect(dicts).toEqual(['en'])
    // предзагрузка: заголовочный и основной шрифт, латиница
    const fonts = page.locator('link[rel="preload"][as="font"]')
    await expect(fonts).toHaveCount(2)
    for (const href of await fonts.evaluateAll((els) => els.map((e) => (e as HTMLLinkElement).href))) expect(href).toMatch(/(unbounded|manrope)-latin-wght/)
    // переключили на русский — догрузился русский словарь; после перезагрузки — кириллица
    await page.getByRole('radiogroup', { name: 'Language' }).getByRole('radio', { name: /^ru$/i }).click()
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Дневник сделок')
    expect(dicts).toEqual(['en', 'ru'])
    await page.reload()
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Дневник сделок')
    for (const href of await fonts.evaluateAll((els) => els.map((e) => (e as HTMLLinkElement).href))) expect(href).toMatch(/(unbounded|manrope)-cyrillic-wght/)
  })

  test('переключатель есть на входе', async ({ page, db }) => {
    await fakeSupabase(page, db, { signedIn: false })
    await page.goto('login')
    await page.getByRole('radiogroup', { name: 'Language' }).getByRole('radio', { name: /^ru$/i }).click()
    await expect(page.getByRole('heading', { name: 'Вход' })).toBeVisible()
  })
})

test.describe('в дневнике', () => {
  test.use({ lang: 'en' })

  test('дашборд на английском: подписи и числа в американском формате ($1,234.56)', async ({ page, db }) => {
    db.trades = [makeTrade(1, { pnl: 1234.56 }), makeTrade(2, { pnl: 100 })]
    await fakeSupabase(page, db)
    await page.goto('dashboard')
    await expect(page.getByRole('heading', { name: 'Statistics' })).toBeVisible()
    await expect(page.getByText('+$1,334.56').first()).toBeVisible()
  })

  test('язык меняется в «Настройки → Оформление»', async ({ page, db }) => {
    await fakeSupabase(page, db)
    await page.goto('settings#appearance')
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible()
    // в «Оформлении» — полные названия языков
    await page.getByRole('radio', { name: 'Русский' }).click()
    await expect(page.getByRole('heading', { name: 'Настройки' })).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru')
  })
})

test.describe('главная на английском (как у нового человека)', () => {
  test.use({ lang: null })

  test('биржи и «Воронка», «How it works», чеки за ошибки, 8 вопросов', async ({ page, db }) => {
    await fakeSupabase(page, db, { signedIn: false })
    await page.goto('')
    const ex = page.getByRole('region', { name: 'Works with' })
    await expect(ex.getByText('Trades arrive on their own')).toBeVisible()
    await expect(ex.getByText(/read-only exchange key/)).toBeVisible()
    await expect(ex.getByRole('heading', { name: 'Or upload a file' })).toBeVisible()
    // «Воронка»: семь бирж дугой, капля долетает до списка — сверху новая строка
    for (const name of ['Bybit', 'Hyperliquid', 'Polymarket', 'Binance', 'OKX', 'BingX', 'Bitget']) await expect(ex.locator('[data-funnel-exchange]').getByText(name, { exact: true })).toBeVisible()
    const rows = ex.locator('[data-funnel-rows] li')
    await ex.locator('[data-funnel]').scrollIntoViewIfNeeded()
    const before = await rows.first().textContent()
    await expect(ex.locator('[data-funnel-exchange][data-lit]')).toHaveCount(1)
    await expect(rows.first()).not.toHaveText(before!, { timeout: 15_000 })
    await expect(page.getByText(/Coming via API/)).toHaveCount(0)
    // чеки: три ошибки, у каждой сделки и итог; напечатались и лежат целиком
    const receipts = page.locator('#receipts')
    await receipts.scrollIntoViewIfNeeded()
    await expect(receipts.getByRole('heading', { name: 'A receipt for every mistake' })).toBeVisible()
    await expect(receipts.locator('[data-receipt]')).toHaveCount(3)
    await expect(receipts.locator('[data-receipts="print"]')).toHaveCount(1)
    const noStop = receipts.locator('[data-receipt="nostop"]')
    await expect(noStop.getByText('−$61.20', { exact: true })).toHaveCount(1)
    await expect(noStop.locator('[data-receipt-total]')).toHaveText(/^−\$\d{3}\.\d{2}$/)
    await expect(page.locator('#faq details')).toHaveCount(8)
    await expect(page.getByText('Do I need a card for the trial?')).toBeVisible()
    if ((page.viewportSize()?.width ?? 0) >= 768) {
      await page.getByRole('link', { name: 'How it works' }).click()
      await expect(page).toHaveURL(/#features$/)
    }
  })

  test('шапка телефона: «Log in» и «Start free», всё помещается на 360px', async ({ page, db }) => {
    await page.setViewportSize({ width: 360, height: 760 })
    await fakeSupabase(page, db, { signedIn: false })
    await page.goto('')
    const header = page.locator('header')
    await expect(header.getByRole('link', { name: 'Start free' })).toBeVisible()
    // «Log in» в шапке телефона — тоже (19.11.2026: без него непонятно, как войти)
    await expect(header.getByRole('link', { name: 'Log in' })).toBeVisible()
    const box = (await header.getByRole('link', { name: 'Start free' }).boundingBox())!
    expect(box.x + box.width).toBeLessThanOrEqual(360)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
  })

  test('тарифы: карточки одной высоты, кнопки на одной линии, описание под ценой', async ({ page, db, isMobile }) => {
    test.skip(isMobile, 'на телефоне карточки друг под другом')
    await fakeSupabase(page, db, { signedIn: false })
    for (const width of [1024, 1440, 1920]) {
      await page.setViewportSize({ width, height: 1000 })
      await page.goto('')
      await page.locator('[data-plan="pro_plus"]').scrollIntoViewIfNeeded()
      for (const hover of [null, 'free', 'pro']) {
        if (hover) await page.locator(`[data-plan="${hover}"]`).hover()
        else await page.mouse.move(1, 1)
        await page.waitForTimeout(700)
        // высота без учёта scale / translate (offsetHeight) и место кнопки внутри карточки
        const m = await page.locator('[data-plan]').evaluateAll((els) =>
          els.map((el) => {
            const card = el as HTMLElement
            const btn = card.querySelector('a') as HTMLElement
            return { h: card.offsetHeight, btn: btn.getBoundingClientRect().bottom - card.getBoundingClientRect().top, scale: card.getBoundingClientRect().height / card.offsetHeight }
          }),
        )
        expect(new Set(m.map((x) => x.h)).size, `ширина ${width}, мышка на ${hover ?? 'ничём'}`).toBe(1)
        const btnBottom = m.map((x) => x.btn / x.scale)
        expect(Math.max(...btnBottom) - Math.min(...btnBottom)).toBeLessThan(2)
      }
    }
    // один и тот же список из 6 строк (палитры и «новые функции первыми» убраны 19.11.2026); чего нет в тарифе — ✕, зачёркнуто, для экранных чтецов «not included»
    for (const [id, off] of [
      ['free', 3],
      ['pro', 1],
      ['pro_plus', 0],
    ] as const) {
      const items = page.locator(`[data-plan="${id}"] li`)
      await expect(items).toHaveCount(6)
      await expect(page.locator(`[data-plan="${id}"] li[data-on="false"]`)).toHaveCount(off)
      await expect(page.locator(`[data-plan="${id}"] li[data-on="false"] .line-through`)).toHaveCount(off)
      await expect(page.locator(`[data-plan="${id}"] li[data-on="false"]`).filter({ hasText: 'not included' })).toHaveCount(off)
    }
    await expect(page.locator('[data-plan="free"] li').nth(0)).toHaveText('50 trades per month')
    await expect(page.locator('[data-plan="pro_plus"] li').nth(0)).toHaveText('Unlimited trades')
    await expect(page.locator('[data-plan="free"] li').nth(3)).toContainText('Polymarket via wallet address')
    await expect(page.locator('[data-plan="pro_plus"] li').nth(3)).toHaveText('Polymarket via wallet address')
    // описание — под ценой, до списка
    const card = page.locator('[data-plan="pro"]')
    const desc = (await card.getByText('For traders on one exchange.').boundingBox())!
    const list = (await card.locator('ul').boundingBox())!
    expect(desc.y).toBeLessThan(list.y)
  })

  test('тарифы: строки списков стоят друг напротив друга, «Free / forever» в строке цены', async ({ page, db, isMobile }) => {
    test.skip(isMobile, 'на телефоне карточки друг под другом')
    await fakeSupabase(page, db, { signedIn: false })
    for (const [width, height] of [
      [1440, 900],
      [1920, 1080],
    ] as const) {
      await page.setViewportSize({ width, height })
      await page.goto('')
      await page.locator('[data-plan="pro_plus"]').scrollIntoViewIfNeeded()
      await page.mouse.move(1, 1) // без мышки впереди Pro Plus (поднята на 20px — так задумано)
      await page.waitForTimeout(800)
      const free = page.locator('[data-plan="free"]')
      await expect(free.locator('[data-price]')).toHaveText(/^Free\s*\/ forever$/)
      await expect(free.getByText('free forever')).toHaveCount(0)
      // верх каждой строки списка у Basic и Pro — на одной линии (±2px)
      const tops = async (id: string) => page.locator(`[data-plan="${id}"] li`).evaluateAll((els) => els.map((e) => e.getBoundingClientRect().top))
      const a = await tops('free')
      const b = await tops('pro')
      expect(a).toHaveLength(6)
      for (let i = 0; i < 6; i++) expect(Math.abs(a[i] - b[i]), `ширина ${width}, строка ${i + 1}`).toBeLessThanOrEqual(2)
      // внутри карточки (без учёта подъёма и масштаба 94 %) строки стоят одинаково у всех трёх, Pro Plus тоже
      const inside = async (id: string) => page.locator(`[data-plan="${id}"] li`).evaluateAll((els) => els.map((e) => (e as HTMLElement).offsetTop))
      const [x, y, z] = [await inside('free'), await inside('pro'), await inside('pro_plus')]
      for (let i = 0; i < 6; i++) expect(Math.max(x[i], y[i], z[i]) - Math.min(x[i], y[i], z[i]), `ширина ${width}, строка ${i + 1} внутри карточек`).toBeLessThanOrEqual(2)
    }
  })
})


// Тарифы на главной: на широком экране ни один пункт списка не переносится — иначе выравнивание строк (useAlignedRows) даёт пустые строки у соседних карточек
for (const lang of ['ru', null] as const)
  test.describe(`тарифы ${lang ?? 'en'}: пункты списка в одну строку`, () => {
    test.use({ lang })
    test('на 1440 и 1920 каждый пункт не выше одной строки', async ({ page, db, isMobile }) => {
      test.skip(isMobile, 'на телефоне карточки друг под другом, переносы допустимы')
      await fakeSupabase(page, db, { signedIn: false })
      for (const [width, height] of [
        [1440, 900],
        [1920, 1080],
      ] as const) {
        await page.setViewportSize({ width, height })
        await page.goto('')
        await page.locator('[data-plan="pro_plus"]').scrollIntoViewIfNeeded()
        await page.mouse.move(1, 1)
        await page.waitForTimeout(800)
        await expect(page.locator('[data-plan] li')).toHaveCount(18)
        const tall = await page.locator('[data-plan] li').evaluateAll((els) =>
          els
            .filter((e) => (e as HTMLElement).offsetHeight > parseFloat(getComputedStyle(e).lineHeight) * 1.6)
            .map((e) => `${e.closest('[data-plan]')!.getAttribute('data-plan')}: ${e.textContent}`),
        )
        expect(tall, `ширина ${width}: пункты в две строки`).toEqual([])
      }
    })
  })
