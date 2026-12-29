/**
 * Фейковый Supabase для сквозных тестов: отвечает на запросы сайта из памяти.
 * Плюс проверка, что на странице не было ошибок JavaScript и нарушений CSP.
 */
import { test as base, expect, type Page } from '@playwright/test'

export const UID = '11111111-1111-1111-1111-111111111111'
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')

type Row = Record<string, unknown>
export type FakeDb = {
  trades: Row[]
  imports: Row[]
  inserted: { table: string; body: unknown }[]
  factors: Row[]
  aal: 'aal1' | 'aal2'
  /** на сколько секунд выдаётся вход; 60 — Supabase продлевает его сразу же (у людей — раз в час) */
  sessionTtl?: number
  usage: { plan: string; trades_created: number; trade_limit: number | null }
  /** «Итоги месяца» открываются сами 1–10 числа — в тестах по умолчанию выключено (иначе окно закроет страницу); true — как у людей */
  recapAuto?: boolean
  /** подсказка у пилюли тарифа при открытии, раз в 10 часов (PlanNudge) — в тестах по умолчанию выключена (cj-plan-nudge-off); true — как у людей */
  planNudge?: boolean
  /** заставка главной (глаз по центру при каждой загрузке главной — LandingIntro) — в тестах по умолчанию выключена (sessionStorage cj-intro-off); true — как у людей */
  landingIntro?: boolean
  /** названия сетапов / эмоций / тегов (по умолчанию — один «Пробой уровня») */
  listNames?: string[]
  /** админка: пользователь — админ; список пользователей; вызванные действия */
  /** сетапы / ошибки / эмоции по таблицам (setups, mistake_tags, emotions); нет — из listNames; правки «Тегов» меняют их */
  lists?: Record<string, { id: string; name: string; archived: boolean }[]>
  isAdmin?: boolean
  adminUsers?: Row[]
  adminRequests?: string[]
  adminCalls?: { fn: string; body: unknown }[]
  /** «Сообщить о проблеме» (0048): что лежит в админке; myReports — свои сообщения со статусом; reportCalls — отправленные из окошка; reportError — чем ответит база */
  reports?: Row[]
  myReports?: Row[]
  reportCalls?: { p_text: string; p_page: string; p_agent: string }[]
  reportError?: { message: string; code: string }
  /** подключения бирж; вызовы функций подключений и серверной функции exchange-proxy */
  connections?: Row[]
  connCalls?: { fn: string; body: Record<string, unknown> }[]
  /** ответ Bybit на проверку ключа: 1 — только чтение */
  bybitReadOnly?: number
  /** номер аккаунта Bybit в ответе query-api (0025) */
  bybitUid?: number
  /** права ключа OKX (по умолчанию read_only) */
  okxPerm?: string
  /** палитра в профиле (0015) */
  palette?: string
  /** своя пара «плюс / минус» (0051) */
  paletteOwn?: string | null
  /** «Настройки → Торговля» (0028): поля профиля поверх значений по умолчанию; PATCH профиля пишет сюда же */
  trading?: Row
  /** вызовы apply_default_fees: true — только посчитать */
  feeCalls?: boolean[]
  profilePatches?: Row[]
  /** оплата криптой (0029): адреса кошельков владельца, счета, переводы без счёта; payCalls — вызовы create_invoice / admin_* */
  pay?: { tron_address: string | null; evm_address: string | null; enabled: boolean }
  invoices?: Row[]
  orphans?: Row[]
  payCalls?: { fn: string; body: Record<string, unknown> }[]
  /** срок тарифа и пробный период в профиле (0016) */
  planUntil?: string | null
  planTrial?: boolean
  /** вход: неверный пароль (ответ 400 invalid_credentials) */
  loginFails?: boolean
  /** регистрация: на эту почту аккаунт уже есть (Supabase отвечает пользователем без identities) */
  emailTaken?: boolean
  /** регистрация с подтверждением почты: signUp возвращает пользователя без сессии («Проверь почту») */
  confirmEmail?: boolean
  /** вызовы входа / регистрации / писем: путь и тело */
  authCalls?: { path: string; body: unknown }[]
  /** заметки дня в календаре (0017): день → текст; noteWrites — что сохраняли (upsert / delete) */
  dayNotes?: Record<string, string>
  /** наборы фильтров (0049); null — таблицы ещё нет */
  filterSets?: { id: string; name: string; query: string }[] | null
  /** свои группы тегов (0041): группы и теги; null — таблиц нет (миграция не применена) */
  tagGroups?: { id: string; name: string; archived?: boolean }[] | null
  groupTags?: { id: string; group_id: string; name: string; archived?: boolean }[]
  /** пополнения и выводы (0040) */
  cashFlows?: { id: string; at: string; amount: number; note: string }[]
  /** изменения и удаления сделок (массовые действия): метод, тело, ?id=in.(…) */
  tradeWrites?: { method: string; body: unknown; ids: string[] }[]
  noteWrites?: { method: string; body: unknown }[]
  /** портфель (0019): монеты с ценами, балансы, цены входа, снимки; вызовы replace_holdings / portfolio_snapshot */
  coins?: Row[]
  holdings?: Row[]
  /** вставки в holdings (каждая — пачка строк) */
  holdingInserts?: Row[][]
  costs?: Row[]
  snapshots?: Row[]
  portfolioCalls?: { fn: string; body: Record<string, unknown> }[]
  /** «Пригласите друга» (0050): своя ссылка и цифры (null — функции в базе нет, строки на сайте нет); вызовы claim_referral */
  referral?: { code: string; invited: number; rewarded: number } | null
  referralClaims?: string[]
  /** ссылка «поделиться» (0022): своя ссылка и портфель, который отдаёт shared_portfolio */
  share?: { token: string; show_amounts: boolean } | null
  shared?: Record<string, unknown> | null
  costWrites?: { method: string; body: unknown }[]
  /** этап 2 (0020): история спотовых покупок / продаж */
  spotFills?: Row[]
  /** spot_sync: подключение → докуда загружена история спота */
  spotCursors?: Record<string, string>
  /** демо без регистрации (0024): вошли гостем (signInAnonymously); анонимный вход выключен в Supabase */
  guest?: boolean
  anonDisabled?: boolean
  /** удалённые сделки биржи (0042): пишет DELETE, читает синхронизация */
  deletedTrades?: Row[]
  /** загрузка скриншота в хранилище не удаётся */
  storageFails?: boolean
  /** график сделки: какие биржи отдают свечи (по умолчанию все); куда ходил сайт */
  candleHosts?: string[]
  candleCalls?: string[]
}

/** Картинка 1×1 (иконка монеты из Storage) */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')

export function makeTrade(i: number, over: Row = {}): Row {
  const entry = new Date(Date.UTC(2026, 8, 1 + i, 10)).toISOString()
  const exit = new Date(Date.UTC(2026, 8, 1 + i, 14)).toISOString()
  const pnl = i % 3 === 0 ? -40 - i : 60 + i
  return {
    id: `00000000-0000-0000-0000-${String(i).padStart(12, '0')}`, user_id: UID, exchange: 'bybit', market_type: 'linear',
    symbol: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'][i % 3], side: i % 2 ? 'short' : 'long', entry_at: entry, exit_at: exit,
    entry_price: 100, exit_price: 101, size_usd: 1000, leverage: 5, fee: 1, funding: 0, stop_loss: 99, take_profit: null,
    pnl, pnl_manual: false, r_multiple: pnl / 10, setup_id: 's1', emotion_id: null, note: null, screenshot_path: null,
    source: 'manual', import_id: null, external_id: null, created_at: entry, updated_at: entry, trade_mistakes: [], trade_screenshots: [],
    ...over,
  }
}

function session(db: FakeDb) {
  // запас 400 дней: тесты ставят часы страницы вперёд (31 декабря, январь) — вход не должен считаться просроченным
  const ttl = db.sessionTtl ?? 86400 * 400
  const exp = Math.floor(Date.now() / 1000) + ttl
  const jwt = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: UID, exp, role: 'authenticated', aal: db.aal, amr: [{ method: 'password', timestamp: 1 }] })}.sig`
  const user = db.guest
    ? { id: UID, email: '', aud: 'authenticated', role: 'authenticated', is_anonymous: true, app_metadata: {}, user_metadata: {}, created_at: '2026-11-19T00:00:00Z', factors: [] }
    : { id: UID, email: 'trader@example.com', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z', factors: db.factors }
  return { access_token: jwt, refresh_token: 'r', expires_at: exp, expires_in: ttl, token_type: 'bearer', user }
}

/** Подключить фейковый Supabase к странице; signedIn — положить сессию заранее */
export async function fakeSupabase(page: Page, db: FakeDb, { signedIn = true } = {}) {
  await page.route('https://fake.supabase.test/**', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const path = url.pathname
    const method = req.method()
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    const body = () => { try { return JSON.parse(req.postData() ?? 'null') } catch { return null } }

    if (path === '/auth/v1/user' && method === 'PUT') {
      ;(db.authCalls ??= []).push({ path, body: body() })
      return json(session(db).user)
    }
    if (path === '/auth/v1/user') return json(session(db).user)
    if (['/auth/v1/token', '/auth/v1/signup', '/auth/v1/resend', '/auth/v1/recover'].includes(path)) (db.authCalls ??= []).push({ path, body: body() })
    if (path === '/auth/v1/token' && db.loginFails)
      return json({ code: 'invalid_credentials', error_code: 'invalid_credentials', msg: 'Invalid login credentials' }, 400)
    if (path === '/auth/v1/token') return json(session(db))
    // signInAnonymously — тот же /signup, но без почты: гость демо
    if (path === '/auth/v1/signup' && !(body() as { email?: string } | null)?.email) {
      if (db.anonDisabled) return json({ code: 'anonymous_provider_disabled', error_code: 'anonymous_provider_disabled', msg: 'Anonymous sign-ins are disabled' }, 422)
      db.guest = true
      return json(session(db))
    }
    if (path.endsWith('/rpc/delete_my_account')) {
      ;(db.authCalls ??= []).push({ path, body: null })
      return route.fulfill({ status: 204 })
    }
    if (path === '/auth/v1/signup' && db.emailTaken) return json({ ...session(db).user, identities: [] })
    if (path === '/auth/v1/signup' && db.confirmEmail) return json({ ...session(db).user, identities: [{ id: 'x' }], confirmation_sent_at: new Date().toISOString() })
    if (path === '/auth/v1/signup') return json({ ...session(db), user: { ...session(db).user, identities: [{ id: 'x' }] } })
    if (path === '/auth/v1/resend' || path === '/auth/v1/recover') return json({})
    if (path === '/auth/v1/factors' && method === 'POST')
      return json({ id: 'f-new', type: 'totp', friendly_name: 'x', totp: { qr_code: '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8"/></svg>', secret: 'JBSWY3DPEHPK3PXP', uri: 'otpauth://totp/x' } })
    // код 2FA: подходит только 123456 — после него сессия подтверждена (aal2)
    if (/^\/auth\/v1\/factors\/[^/]+\/challenge$/.test(path)) return json({ id: 'ch1', type: 'totp', expires_at: Math.floor(Date.now() / 1000) + 300 })
    if (/^\/auth\/v1\/factors\/[^/]+\/verify$/.test(path)) {
      if ((body() as { code?: string } | null)?.code !== '123456') return json({ code: 'mfa_verification_failed', error_code: 'mfa_verification_failed', msg: 'Invalid TOTP code entered' }, 422)
      db.aal = 'aal2'
      return json(session(db))
    }
    if (path === '/auth/v1/logout') {
      ;(db.authCalls ??= []).push({ path: path + url.search, body: null })
      return route.fulfill({ status: 204 })
    }
    // комиссия к старым сделкам (0039): подходят сделки без комиссии; p_dry — только посчитать
    if (path.endsWith('/rpc/apply_default_fees')) {
      const dry = (body() as { p_dry?: boolean }).p_dry !== false
      ;(db.feeCalls ??= []).push(dry)
      const fit = db.trades.filter((t) => Number(t.fee) === 0 && t.exit_at)
      if (!dry) for (const t of fit) Object.assign(t, { fee: 1, pnl: Number(t.pnl) - 1 })
      return json(fit.length)
    }
    if (path.endsWith('/rpc/pnl_before')) {
      const at = (body() as { p_at: string | null }).p_at
      return json(db.trades.filter((t) => t.exit_at && (!at || String(t.exit_at) < at)).reduce((s, t) => s + Number(t.pnl ?? 0), 0))
    }
    if (path.endsWith('/rpc/get_my_usage')) return json({ ...db.usage, month: '2026-11-01' })
    if (path.endsWith('/rpc/is_admin')) return json(Boolean(db.isAdmin && !db.guest))
    if (path.includes('/rpc/admin_')) {
      ;(db.adminRequests ??= []).push(path)
      if (!db.isAdmin || db.guest) return json({ message: 'NOT_ADMIN', code: '42501' }, 403)
    }
    // оплата криптой (0029)
    if (path === '/rest/v1/payment_settings') return db.pay ? json(db.pay) : json(null)
    if (path === '/rest/v1/payment_invoices') {
      const id = url.searchParams.get('id')?.replace(/^eq\./, '')
      const list = db.invoices ?? []
      if (id) return json(list.find((i) => i.id === id) ?? null)
      // открытый счёт тарифа (окно «Купить»): status=eq.pending&plan=eq.…&expires_at=gt.…; иначе — история оплат
      const status = url.searchParams.get('status')?.replace(/^eq\./, '') ?? 'paid'
      const plan = url.searchParams.get('plan')?.replace(/^eq\./, '')
      const after = url.searchParams.get('expires_at')?.replace(/^gt\./, '')
      const found = list.filter((i) => i.status === status && (!plan || i.plan === plan) && (!after || String(i.expires_at) > after))
      if (req.headers()['accept']?.includes('vnd.pgrst.object')) return json(found.at(-1) ?? null)
      return json(found)
    }
    if (path.endsWith('/rpc/create_invoice')) {
      const b = body() as Record<string, unknown>
      ;(db.payCalls ??= []).push({ fn: 'create_invoice', body: b })
      if (!db.pay?.enabled) return json({ message: 'PAY_DISABLED', code: 'P0001' }, 400)
      // как plan_price в базе: Pro $12, Pro Plus $19; 3 / 6 / 12 мес — скидка 4 / 8 / 12 %, до целого доллара
      const months = Number(b.p_months)
      const disc = { 1: 0, 3: 0.04, 6: 0.08, 12: 0.12 }[months as 1 | 3 | 6 | 12] ?? 0
      const price = Math.round((b.p_plan === 'pro' ? 12 : 19) * months * (1 - disc))
      const inv = {
        id: `inv-${(db.invoices ?? []).length + 1}`, plan: b.p_plan, months, network: b.p_network, token: b.p_token,
        amount: (price + 0.0047).toFixed(6), address: b.p_network === 'tron' ? db.pay.tron_address : db.pay.evm_address,
        status: 'pending', created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 3600_000).toISOString(), paid_at: null, tx_hash: null, paid_until: null,
      }
      ;(db.invoices ??= []).push(inv)
      return json(inv)
    }
    if (path.endsWith('/rpc/admin_list_payments')) return json({ invoices: db.invoices ?? [], orphans: db.orphans ?? [] })
    if (path.endsWith('/rpc/admin_set_payment_settings') || path.endsWith('/rpc/admin_attach_transfer')) {
      const b = body() as Record<string, unknown>
      ;(db.payCalls ??= []).push({ fn: path.split('/').pop()!, body: b })
      if (path.endsWith('settings')) db.pay = { tron_address: (b.p_tron as string) || null, evm_address: (b.p_evm as string) || null, enabled: Boolean(b.p_enabled) }
      return json(null)
    }
    if (path.endsWith('/rpc/report_problem')) {
      if (db.reportError) return json(db.reportError, 400)
      const b = body() as { p_text: string; p_page: string; p_agent: string }
      ;(db.reportCalls ??= []).push(b)
      ;(db.myReports ??= []).unshift({ id: `m${db.reportCalls.length}`, text: b.p_text, status: 'new', created_at: new Date().toISOString() })
      return json('99999999-0048-0000-0000-000000000001')
    }
    if (path.endsWith('/rpc/admin_list_reports')) return json(db.reports ?? [])
    if (path === '/rest/v1/problem_reports') return json(db.myReports ?? [])
    if (path.endsWith('/rpc/admin_set_report_status')) {
      const b = body() as { p_id: string; p_status: string }
      for (const r of db.reports ?? []) if (r.id === b.p_id) r.status = b.p_status
      return route.fulfill({ status: 204 })
    }
    if (path.endsWith('/rpc/admin_list_users')) return json(db.adminUsers ?? [])
    if (path.endsWith('/rpc/admin_set_plan') || path.endsWith('/rpc/admin_reset_usage') || path.endsWith('/rpc/admin_set_admin')) {
      ;(db.adminCalls ??= []).push({ fn: path.split('/').pop()!, body: body() })
      return route.fulfill({ status: 204 })
    }
    // ---------- портфель (0019) ----------
    if (path.startsWith('/storage/v1/object/public/coin-icons/')) return route.fulfill({ status: 200, contentType: 'image/png', body: PNG })
    // загрузка скриншота: storageFails — хранилище не ответило
    if (method === 'POST' && path.startsWith('/storage/v1/object/screenshots/')) {
      if (db.storageFails) return json({ statusCode: '500', error: 'Internal', message: 'storage down' }, 500)
      return json({ Id: 'f1', Key: path.replace('/storage/v1/object/', '') })
    }
    // папка скриншотов пустая («Начать с нуля», удаление аккаунта)
    if (path === '/storage/v1/object/list/screenshots') return json([])
    if (path === '/rest/v1/portfolio_shares') return json(db.share ? [db.share] : [])
    if (path.endsWith('/rpc/share_portfolio')) {
      const b = (body() ?? {}) as { p_show_amounts?: boolean; p_new_token?: boolean }
      ;(db.portfolioCalls ??= []).push({ fn: 'share_portfolio', body: b as Record<string, unknown> })
      const token = !db.share || b.p_new_token ? `${'ab'.repeat(15)}${String((db.portfolioCalls?.length ?? 0) % 100).padStart(2, '0')}` : db.share.token
      db.share = { token, show_amounts: Boolean(b.p_show_amounts) }
      return json(token)
    }
    if (path.endsWith('/rpc/unshare_portfolio')) {
      db.share = null
      return route.fulfill({ status: 204 })
    }
    if (path.endsWith('/rpc/shared_portfolio')) {
      const b = (body() ?? {}) as { p_token?: string }
      return json(db.share && b.p_token === db.share.token ? (db.shared ?? null) : null)
    }
    if (path === '/rest/v1/coins') {
      // логотипы плашек просят только свои монеты: symbol=in.(BTC,ETH)
      const only = /^in\.\((.*)\)$/.exec(url.searchParams.get('symbol') ?? '')
      const want = only ? new Set(only[1].split(',').map((x) => x.replace(/^"|"$/g, ''))) : null
      return json((db.coins ?? []).filter((c) => !want || want.has(String(c.symbol))))
    }
    if (path === '/rest/v1/portfolio_snapshots') return json(db.snapshots ?? [])
    if (path === '/rest/v1/spot_fills') return json(db.spotFills ?? [])
    // докуда загружена история спота — как в базе: одна строка на подключение (0020)
    if (path === '/rest/v1/spot_sync') {
      const cursor = db.spotCursors?.[(url.searchParams.get('connection_id') ?? '').slice(3)]
      return json(cursor ? [{ cursor_at: cursor }] : [])
    }
    if (path.endsWith('/rpc/my_referral'))
      return db.referral ? json(db.referral) : route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ code: 'PGRST202', message: 'Could not find the function' }) })
    if (path.endsWith('/rpc/claim_referral')) {
      ;(db.referralClaims ??= []).push(String((body() as { p_code?: string }).p_code))
      return json(false)
    }
    if (path.endsWith('/rpc/spot_assets')) return json([...new Set((db.spotFills ?? []).map((f) => f.asset))].map((asset) => ({ asset, still_open: true })))
    if (path.endsWith('/rpc/add_spot_fills')) {
      const b = (body() ?? {}) as Record<string, unknown>
      ;(db.portfolioCalls ??= []).push({ fn: 'add_spot_fills', body: b })
      const items = (b.p_items ?? []) as Row[]
      const have = new Set((db.spotFills ?? []).map((f) => f.external_id))
      db.spotFills = [...(db.spotFills ?? []), ...items.filter((f) => !have.has(f.external_id)).map((f) => ({ ...f, connection_id: b.p_connection }))]
      if (b.p_cursor) (db.spotCursors ??= {})[String(b.p_connection)] = String(b.p_cursor)
      return json(items.length)
    }
    if (path === '/rest/v1/holdings') {
      const list = (db.holdings ??= [])
      if (method === 'POST') {
        // одна монета (форма «Добавить монету») или пачка (демо-портфель гостя)
        const rows = ([] as Row[]).concat(body() as Row | Row[])
        for (const b of rows) list.push({ id: `m${list.length + 1}`, connection_id: null, value_usd: null, note: null, updated_at: new Date().toISOString(), ...b })
        ;(db.holdingInserts ??= []).push(rows)
        return json(null, 201)
      }
      if (method === 'DELETE') {
        const id = (url.searchParams.get('id') ?? '').replace(/^eq\./, '')
        db.holdings = list.filter((h) => h.id !== id)
        return route.fulfill({ status: 204, body: '' })
      }
      return json(list)
    }
    if (path === '/rest/v1/asset_costs') {
      const list = (db.costs ??= [])
      if (method === 'POST' || method === 'DELETE') {
        ;(db.costWrites ??= []).push({ method, body: body() })
        if (method === 'POST') {
          for (const b of ([] as Row[]).concat(body() as Row | Row[])) db.costs = [...(db.costs ?? []).filter((c) => c.symbol !== b.symbol), { symbol: b.symbol, avg_price: b.avg_price }]
        } else {
          const sym = (url.searchParams.get('symbol') ?? '').replace(/^eq\./, '')
          db.costs = list.filter((c) => c.symbol !== sym)
        }
        return route.fulfill({ status: method === 'POST' ? 201 : 204, body: '' })
      }
      return json(list)
    }
    if (path.endsWith('/rpc/replace_holdings') || path.endsWith('/rpc/portfolio_snapshot')) {
      const b = (body() ?? {}) as Record<string, unknown>
      ;(db.portfolioCalls ??= []).push({ fn: path.split('/').pop()!, body: b })
      if (path.endsWith('/rpc/portfolio_snapshot')) return json(null)
      const items = (b.p_items ?? []) as Row[]
      db.holdings = [
        ...(db.holdings ?? []).filter((h) => h.connection_id !== b.p_connection),
        ...items.map((it, i) => ({ id: `x${i}`, connection_id: b.p_connection, value_usd: null, note: null, updated_at: new Date().toISOString(), ...it, symbol: String(it.symbol).toUpperCase() })),
      ]
      return json(items.length)
    }
    if (path === '/rest/v1/exchange_connections') return json((db.connections ?? []).map(({ account_uid: _uid, ...c }) => c))
    // 0025: номер аккаунта биржи; тот же аккаунт уже подключён другим ключом — DUPLICATE_ACCOUNT (как уникальный индекс в базе)
    if (path.endsWith('/rpc/set_connection_account')) {
      const b = (body() ?? {}) as { p_id?: string; p_uid?: string }
      ;(db.connCalls ??= []).push({ fn: 'set_connection_account', body: b as Record<string, unknown> })
      const conns = db.connections ?? []
      const me = conns.find((c) => c.id === b.p_id)
      if (me && conns.some((c) => c.id !== me.id && c.exchange === me.exchange && c.account_uid === b.p_uid))
        return json({ message: 'DUPLICATE_ACCOUNT', code: 'P0001' }, 400)
      if (me) me.account_uid = b.p_uid
      return route.fulfill({ status: 204 })
    }
    if (path.endsWith('_exchange_connection') || path === '/functions/v1/exchange-proxy') {
      const b = (body() ?? {}) as Record<string, unknown>
      const fn = path.split('/').pop()!
      ;(db.connCalls ??= []).push({ fn, body: b })
      const conns = (db.connections ??= [])
      if (fn === 'add_exchange_connection') {
        const id = `c${conns.length + 1}`
        conns.push({ id, exchange: b.p_exchange, label: b.p_label, api_key: b.p_exchange === 'solana' ? String(b.p_api_key).trim() : String(b.p_api_key).toLowerCase(), last_sync_at: null, cursor_at: null, last_error: null, created_at: new Date().toISOString() })
        return json(id)
      }
      if (fn === 'delete_exchange_connection') {
        db.connections = conns.filter((c) => c.id !== b.p_id)
        return route.fulfill({ status: 204 })
      }
      if (fn === 'touch_exchange_connection') {
        const c = conns.find((x) => x.id === b.p_id)
        if (c) Object.assign(c, { last_sync_at: new Date().toISOString(), cursor_at: b.p_cursor ?? c.cursor_at, last_error: b.p_error })
        return route.fulfill({ status: 204 })
      }
      // exchange-proxy: Polymarket — закрытые позиции
      if (b.path === '/v2/positions')
        return json({
          data: [{ conditionId: '0xabcdef0123456789', title: 'Will BTC hit 150k in 2026?', outcome: 'Yes', avgPrice: 0.4, totalBought: 100, realizedPnl: 60, timestamp: 1793000000 }],
          pagination: { next_cursor: null },
        })
      const params = (b.params ?? {}) as Record<string, number | string>
      // exchange-proxy: ответы OKX (права ключа, инструменты, закрытые позиции)
      if (b.path === '/api/v5/account/config') return json({ code: '0', msg: '', data: [{ perm: db.okxPerm ?? 'read_only' }] })
      if (b.path === '/api/v5/public/instruments') return json({ code: '0', msg: '', data: [{ instId: 'BTC-USDT-SWAP', ctVal: '0.01', ctType: 'linear' }] })
      if (b.path === '/api/v5/account/positions-history') {
        const t = String(Date.now() - 3_600_000)
        const pos = { instId: 'BTC-USDT-SWAP', posId: 'okx-1', direction: 'long', type: '2', openAvgPx: '60000', closeAvgPx: '61000', closeTotalPos: '3', realizedPnl: '29.1', fee: '-0.72', fundingFee: '-0.18', lever: '10', cTime: t, uTime: t }
        return json({ code: '0', msg: '', data: Number(params.after) > Date.now() - 60_000 ? [pos] : [] })
      }
      // exchange-proxy: спотовые покупки Bybit (портфель, этап 2) — одна покупка BTC в последнем окне
      if (b.path === '/v5/execution/list' && params.category === 'spot') {
        const t = Date.now() - 2 * 86_400_000
        const inWindow = Number(params.startTime) <= t && t <= Number(params.endTime)
        const item = { symbol: 'BTCUSDT', side: 'Buy', execQty: '0.25', execPrice: '80000', execFee: '0', execId: 'spot-1', execTime: String(t) }
        return json({ retCode: 0, retMsg: 'OK', result: { list: inWindow ? [item] : [], nextPageCursor: '' } })
      }
      // exchange-proxy: балансы Bybit (портфель)
      if (b.path === '/v5/account/wallet-balance')
        // единый счёт: 5 000 USDT — маржа фьючерсов, в спотовый портфель не идут
        return json({ retCode: 0, retMsg: 'OK', result: { list: [{ coin: [{ coin: 'BTC', equity: '0.25' }, { coin: 'USDT', equity: '5000' }, { coin: 'SHIB', equity: '10' }] }] } })
      if (b.path === '/v5/asset/transfer/query-account-coins-balance')
        return json({ retCode: 0, retMsg: 'OK', result: { balance: [{ coin: 'ETH', walletBalance: '2' }, { coin: 'USDT', walletBalance: '1200.5' }] } })
      if (b.path === '/v5/earn/position') return json({ retCode: 0, retMsg: 'OK', result: { list: [] } })
      // exchange-proxy: ответы Bybit
      if (b.path === '/v5/user/query-api') return json({ retCode: 0, retMsg: 'OK', result: { readOnly: db.bybitReadOnly ?? 1, userID: db.bybitUid ?? 1001 } })
      const recent = params.category === 'linear' && Number(params.endTime) > Date.now() - 7 * 86_400_000 && !params.cursor
      const item = { symbol: 'ETHUSDT', orderId: 'bb-1', side: 'Buy', closedSize: '1', cumEntryValue: '3000', avgEntryPrice: '3000', cumExitValue: '2900', avgExitPrice: '2900', closedPnl: '98', leverage: '5', createdTime: String(Date.now() - 3_600_000), updatedTime: String(Date.now() - 3_600_000) }
      return json({ retCode: 0, retMsg: 'OK', result: { list: recent ? [item] : [], nextPageCursor: '' } })
    }
    if (path === '/rest/v1/profiles') {
      if (method === 'PATCH') {
        const b = JSON.parse(req.postData() || '{}')
        if (b.palette) db.palette = b.palette
        if ('palette_own' in b) db.paletteOwn = b.palette_own
        ;(db.profilePatches ??= []).push(b)
        const { palette: _p, palette_own: _po, timezone: _tz, starting_balance: _sb, display_name: _dn, ...trading } = b
        if (Object.keys(trading).length) db.trading = { ...db.trading, ...trading }
      }
      return json({
        id: UID, display_name: null, plan: db.usage.plan, plan_until: db.planUntil ?? null, plan_trial: db.planTrial ?? false, timezone: 'Europe/Moscow', starting_balance: 5000, locale: 'ru', palette: db.palette ?? 'classic', palette_own: db.paletteOwn ?? null,
        risk_unit: 'pct', risk_per_trade: null, daily_loss_limit: null, fee_maker: null, fee_taker: null, fee_entry: 'taker', fee_exit: 'taker', default_exchange: null, default_leverage: null,
        breakeven_usd: null, max_loss_per_trade: null, max_leverage: null, default_stop_pct: null, default_take_pct: null,
        ...db.trading,
      })
    }
    if (['/rest/v1/setups', '/rest/v1/emotions', '/rest/v1/mistake_tags'].includes(path)) {
      const kind = path.split('/').pop()!
      const names = db.listNames ?? ['Пробой уровня']
      const lists = (db.lists ??= {})
      const rows = (lists[kind] ??= names.map((name, i) => ({ id: i === 0 ? 's1' : `s${i + 1}`, name, archived: false })))
      const id = url.searchParams.get('id')?.replace('eq.', '')
      if (method === 'POST') {
        const row = { id: `${kind}-${rows.length + 1}`, name: String(body().name), archived: false }
        rows.push(row)
        return json(row, 201)
      }
      if (method === 'PATCH') Object.assign(rows.find((r) => r.id === id) ?? {}, body())
      if (method === 'DELETE') lists[kind] = rows.filter((r) => r.id !== id)
      if (method !== 'GET') return route.fulfill({ status: 204, body: '' })
      return json(rows.map((r, i) => ({ ...r, user_id: UID, sort_order: i, created_at: '' })))
    }
    if (path === '/rest/v1/trades') {
      // связи с тегами своих групп нет (0041 не применена) — настоящий Supabase отвечает так на весь запрос
      if (db.tagGroups === null && (url.searchParams.get('select') ?? '').includes('trade_group_tags'))
        return json({ code: 'PGRST200', message: "Could not find a relationship between 'trades' and 'trade_group_tags' in the schema cache" }, 400)
      if (method === 'GET' || method === 'HEAD') {
        // проверка дублей при импорте и синхронизации: какие из этих номеров уже записаны
        const known = url.searchParams.get('external_id')
        if (known) return json(db.trades.filter((t) => t.external_id && known.replace(/^in\.\(|\)$|"/g, '').split(',').includes(String(t.external_id))))
        if (url.searchParams.get('id')) return json(db.trades.find((t) => `eq.${t.id}` === url.searchParams.get('id')) ?? null)
        // как настоящий Supabase: не больше 1000 строк за раз (offset/limit) и общее число в Content-Range
        const offset = Number(url.searchParams.get('offset') ?? 0)
        const limit = Math.min(Number(url.searchParams.get('limit') ?? 1000), 1000)
        // период, как у настоящего Supabase: or=(and(exit_at.gte."…",exit_at.lt."…"),and(exit_at.is.null,entry_at.gte."…",…)) — lib/tradeDate.ts
        const groups = [...(url.searchParams.get('or') ?? '').matchAll(/and\(([^)]*)\)/g)].map((g) =>
          g[1].split(',').map((c) => /^(\w+)\.(gte|lt|is)\.(.*)$/.exec(c)!.slice(1) as [string, string, string]),
        )
        const fits = (t: Row, [col, op, v]: [string, string, string]) => {
          if (op === 'is') return t[col] === null
          const at = t[col] ? Date.parse(String(t[col])) : NaN
          const lim = Date.parse(v.replaceAll('"', ''))
          return op === 'gte' ? at >= lim : at < lim
        }
        // «старые сделки» (features/connections/lateTrades.ts): только по API и записанные до / после момента
        const source = url.searchParams.get('source')
        const written = url.searchParams.get('created_at')?.match(/^(gt|lte)\.(.*)$/)
        const side = (t: Row) => !written || Date.parse(String(t.created_at)) > Date.parse(written[2]) === (written[1] === 'gt')
        const rows = db.trades.filter((t) => (!groups.length || groups.some((g) => g.every((c) => fits(t, c)))) && (!source || source === `eq.${t.source}`) && side(t))
        if (source && url.searchParams.get('order')?.startsWith('exit_at.desc')) rows.sort((a, b) => Date.parse(String(b.exit_at)) - Date.parse(String(a.exit_at)))
        const page = rows.slice(offset, offset + limit)
        const total = rows.length
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: {
            'content-range': `${page.length ? `${offset}-${offset + page.length - 1}` : '*'}/${total}`,
            'access-control-expose-headers': 'Content-Range',
            'access-control-allow-origin': '*',
          },
          body: JSON.stringify(page),
        })
      }
      if (method === 'POST') {
        const b = body()
        // номер сделки уже занят — как первичный ключ в базе
        const row = b as Row
        if (!Array.isArray(b) && row.id && db.trades.some((t) => t.id === row.id))
          return json({ code: '23505', message: 'duplicate key value violates unique constraint "trades_pkey"' }, 409)
        db.inserted.push({ table: 'trades', body: b })
        for (const row of Array.isArray(b) ? b : [b]) db.trades.push(makeTrade(db.trades.length + 100, { created_at: new Date().toISOString(), ...row }))
        return route.fulfill({ status: 201, body: '' })
      }
      // массовые действия: PATCH / DELETE с ?id=in.(a,b,…) — применяем к db.trades, как база
      const idParam = url.searchParams.get('id') ?? ''
      const m = /^in\.\((.*)\)$/.exec(idParam)
      const ids = m ? m[1].split(',').map((x) => x.replace(/"/g, '')) : idParam.startsWith('eq.') ? [idParam.slice(3)] : []
      ;(db.tradeWrites ??= []).push({ method, body: body(), ids })
      if (method === 'PATCH' && ids.length) {
        const b = body() as Record<string, unknown>
        db.trades = db.trades.map((t) => (ids.includes(String(t.id)) ? { ...t, ...b } : t))
      }
      // правка одной сделки по номеру биржи (синхронизация: новый итог Polymarket)
      const ext = url.searchParams.get('external_id')
      if (method === 'PATCH' && ext?.startsWith('eq.')) db.trades = db.trades.map((t) => (`eq.${t.external_id}` === ext ? { ...t, ...body() } : t))
      // удалённую сделку биржи база запоминает (0042)
      if (method === 'DELETE')
        for (const t of db.trades) if (t.external_id && ids.includes(String(t.id))) (db.deletedTrades ??= []).push({ external_id: t.external_id, deleted_at: new Date().toISOString() })
      // «Начать с нуля»: DELETE ?user_id=eq.… — все сделки
      if (method === 'DELETE' && url.searchParams.get('user_id') === `eq.${UID}`) db.trades = []
      if (method === 'DELETE' && ids.length) db.trades = db.trades.filter((t) => !ids.includes(String(t.id)))
      return route.fulfill({ status: 204, body: '' })
    }
    if (path === '/rest/v1/deleted_trades') return json(db.deletedTrades ?? [])
    // свои группы тегов (0041)
    if (path === '/rest/v1/tag_groups' || path === '/rest/v1/group_tags') {
      if (db.tagGroups === null) return json({ code: 'PGRST205', message: `Could not find the table 'public.${path.slice(9)}'` }, 404)
      const isGroups = path === '/rest/v1/tag_groups'
      const list = (isGroups ? (db.tagGroups ??= []) : (db.groupTags ??= [])) as { id: string; name: string; archived?: boolean; group_id?: string }[]
      const row = (x: (typeof list)[number]) => ({ archived: false, sort_order: 0, created_at: '', user_id: UID, ...x })
      const id = url.searchParams.get('id')?.replace(/^eq\./, '')
      if (method === 'GET') return json(list.map(row))
      if (method === 'POST') {
        const b = body() as { name: string; group_id?: string }
        if (list.some((x) => x.name === b.name && x.group_id === b.group_id)) return json({ code: '23505', message: 'duplicate key value violates unique constraint' }, 409)
        const rec = { id: `${isGroups ? 'tg' : 'gt'}-${list.length + 1}-${Date.now() % 1e6}`, name: b.name, ...(b.group_id ? { group_id: b.group_id } : {}) }
        list.push(rec)
        return json(row(rec), 201)
      }
      if (method === 'PATCH') {
        Object.assign(list.find((x) => x.id === id) ?? {}, body())
        return route.fulfill({ status: 204, body: '' })
      }
      if (method === 'DELETE') {
        if (isGroups) {
          db.tagGroups = db.tagGroups!.filter((x) => x.id !== id)
          const gone = new Set((db.groupTags ?? []).filter((x) => x.group_id === id).map((x) => x.id))
          db.groupTags = (db.groupTags ?? []).filter((x) => !gone.has(x.id))
          for (const t of db.trades) t.trade_group_tags = ((t.trade_group_tags as { tag_id: string }[] | undefined) ?? []).filter((m) => !gone.has(m.tag_id))
        } else {
          db.groupTags = db.groupTags!.filter((x) => x.id !== id)
          for (const t of db.trades) t.trade_group_tags = ((t.trade_group_tags as { tag_id: string }[] | undefined) ?? []).filter((m) => m.tag_id !== id)
        }
        return route.fulfill({ status: 204, body: '' })
      }
    }
    // наборы фильтров списка сделок (0049)
    if (path === '/rest/v1/filter_sets') {
      if (db.filterSets === null) return json({ code: 'PGRST205', message: "Could not find the table 'public.filter_sets'" }, 404)
      const list = (db.filterSets ??= [])
      const id = url.searchParams.get('id')?.replace(/^eq\./, '')
      const taken = (name: unknown) => list.some((x) => x.name === name && x.id !== id)
      const duplicate = () => json({ code: '23505', message: 'duplicate key value violates unique constraint' }, 409)
      if (method === 'GET') return json(list.map((x) => ({ user_id: UID, created_at: '', ...x })))
      if (method === 'POST' || method === 'PATCH') {
        const b = body() as { name?: string; query?: string }
        if (b.name && taken(b.name)) return duplicate()
        if (method === 'POST') list.push({ id: `fs-${list.length + 1}`, name: b.name!, query: b.query! })
        else Object.assign(list.find((x) => x.id === id) ?? {}, b)
        return route.fulfill({ status: method === 'POST' ? 201 : 204, body: '' })
      }
      if (method === 'DELETE') {
        db.filterSets = list.filter((x) => x.id !== id)
        return route.fulfill({ status: 204, body: '' })
      }
    }
    if (path === '/rest/v1/trade_group_tags') {
      const tagsOf = (t: Row) => ((t.trade_group_tags as { tag_id: string }[] | undefined) ??= [])
      if (method === 'POST') {
        for (const r of [body()].flat() as { trade_id: string; tag_id: string }[]) {
          const t = db.trades.find((x) => String(x.id) === r.trade_id)
          if (t && !tagsOf(t).some((m) => m.tag_id === r.tag_id)) tagsOf(t).push({ tag_id: r.tag_id })
        }
        return json([], 201)
      }
      if (method === 'DELETE') {
        const tid = url.searchParams.get('trade_id')?.replace(/^eq\./, '')
        // tag_id=in.(…) — снять эти, not.in.(…) — оставить только эти, без условия — снять все
        const cond = /^(not\.)?in\.\((.*)\)$/.exec(url.searchParams.get('tag_id') ?? '')
        const ids = cond?.[2].split(',') ?? []
        const t = db.trades.find((x) => String(x.id) === tid)
        if (t) t.trade_group_tags = tagsOf(t).filter((m) => (cond?.[1] || !cond ? ids.includes(m.tag_id) : !ids.includes(m.tag_id)))
        return route.fulfill({ status: 204, body: '' })
      }
    }
    if (path === '/rest/v1/cash_flows') {
      const list = (db.cashFlows ??= [])
      if (method === 'GET') return json([...list].sort((a, b) => b.at.localeCompare(a.at)).map((f) => ({ ...f, user_id: UID, created_at: f.at })))
      if (method === 'POST') {
        const b = body() as { at: string; amount: number; note?: string }
        const row = { id: `cf-${list.length + 1}`, at: b.at, amount: Number(b.amount), note: b.note ?? '' }
        list.push(row)
        return json({ ...row, user_id: UID, created_at: b.at }, 201)
      }
      if (method === 'DELETE') {
        const id = url.searchParams.get('id')?.replace(/^eq\./, '')
        db.cashFlows = list.filter((f) => f.id !== id)
        return route.fulfill({ status: 204, body: '' })
      }
    }
    if (path === '/rest/v1/day_notes') {
      const notes = (db.dayNotes ??= {})
      const row = (day: string) => ({ id: `note-${day}`, user_id: UID, day, text: notes[day], created_at: '', updated_at: '' })
      if (method === 'GET') {
        const day = url.searchParams.get('day')?.replace(/^eq\./, '')
        if (day) return json(notes[day] !== undefined ? row(day) : null)
        return json(Object.keys(notes).map(row))
      }
      ;(db.noteWrites ??= []).push({ method, body: body() })
      if (method === 'POST') {
        const b = body() as { day: string; text: string }
        // как триггер в базе: записать заметку — только Pro Plus
        if (db.usage.plan !== 'pro_plus') return json({ message: 'PLAN_FEATURE', code: 'P0001' }, 400)
        notes[b.day] = b.text
        return json(row(b.day), 201)
      }
      if (method === 'DELETE') {
        const day = url.searchParams.get('day')?.replace(/^eq\./, '')
        if (day) delete notes[day]
        return route.fulfill({ status: 204, body: '' })
      }
    }
    if (path === '/rest/v1/imports') {
      if (method === 'POST') {
        const rec = { id: 'imp-1', created_at: new Date().toISOString(), rows_imported: 0, rows_skipped: 0, ...body() }
        db.imports.push(rec)
        return json(rec, 201)
      }
      if (method === 'PATCH') {
        Object.assign(db.imports[0] ?? {}, body())
        return route.fulfill({ status: 204, body: '' })
      }
      return json(db.imports)
    }
    if (method === 'POST' || method === 'PATCH' || method === 'DELETE') {
      db.inserted.push({ table: path, body: body() })
      return route.fulfill({ status: method === 'POST' ? 201 : 204, body: '' })
    }
    return json([])
  })
  // свечи для графика сделки (lib/candles.ts): цена около 100 на любое окно; биржа не из candleHosts — 503
  await page.route(/^https:\/\/(api\.bybit\.com|api\.binance\.com|fapi\.binance\.com|www\.okx\.com)\//, async (route) => {
    const url = new URL(route.request().url())
    ;(db.candleCalls ??= []).push(url.href)
    if (db.candleHosts && !db.candleHosts.includes(url.hostname)) return route.fulfill({ status: 503, body: '' })
    const q = url.searchParams
    const ivMs: Record<string, number> = { '1': 6e4, '1m': 6e4, '5': 3e5, '5m': 3e5, '15': 9e5, '15m': 9e5, '60': 36e5, '1h': 36e5, '1H': 36e5, '240': 144e5, '4h': 144e5, '4H': 144e5, D: 864e5, '1d': 864e5, '1Dutc': 864e5 }
    const ms = ivMs[q.get('interval') ?? q.get('bar') ?? '1m'] ?? 6e4
    const from = Number(q.get('start') ?? q.get('startTime') ?? 0)
    const to = Number(q.get('end') ?? q.get('endTime') ?? q.get('after') ?? 0)
    const rows: string[][] = []
    for (let t = Math.ceil(from / ms) * ms; t < to && rows.length < 1000; t += ms) {
      // похоже на рынок: сумма волн разной длины (детерминированно по времени — одинаково на любом окне)
      const p = (x: number) => 100 + Math.sin(x / 9) * 1.2 + Math.sin(x / 2.7 + 1) * 0.45 + Math.sin(x / 1.1 + 2) * 0.2
      const o = p(t / ms)
      const c = p(t / ms + 1)
      rows.push([String(t), o.toFixed(2), (Math.max(o, c) + 0.3).toFixed(2), (Math.min(o, c) - 0.3).toFixed(2), c.toFixed(2)])
    }
    const body = url.hostname === 'api.bybit.com' ? { retCode: 0, result: { list: rows.reverse() } } : url.hostname === 'www.okx.com' ? { code: '0', data: [] } : rows
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(body) })
  })
  if (signedIn) await page.addInitScript((s) => localStorage.setItem('sb-fake-auth-token', JSON.stringify(s)), session(db))
  // итоги прошлого месяца «уже видел» (пояс профиля — Москва), чтобы окно не открывалось само поверх других тестов
  if (!db.planNudge)
    await page.addInitScript(() => {
      try {
        localStorage.setItem('cj-plan-nudge-off', '1')
      } catch {
        /* iframe-песочница: хранилища нет */
      }
    })
  if (!db.landingIntro)
    await page.addInitScript(() => {
      try {
        sessionStorage.setItem('cj-intro-off', '1')
      } catch {
        /* iframe-песочница: хранилища нет — заставки и так нет */
      }
    })
  if (!db.recapAuto)
    await page.addInitScript(() => {
      const [y, m] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit' }).format(new Date()).split('-').map(Number)
      try {
        localStorage.setItem('cj-recap-seen', m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`)
        localStorage.setItem('cj-recap-year-seen', m === 1 ? `${y - 1}` : `${y}`)
      } catch {
        /* iframe-песочница: хранилища нет (framing.spec) */
      }
    })
}

/** Тест с фейковой базой и автоматической проверкой: нет ошибок JS и нарушений CSP */
/**
 * lang — язык сайта в тесте. Сайт по умолчанию на английском, а большинство тестов сверяет русские тексты,
 * поэтому по умолчанию ставим 'ru' (только если язык ещё не выбран — переключение в самом тесте сохраняется).
 * null — ничего не ставить: сайт откроется на языке по умолчанию (английском). test.use({ lang: null })
 */
export const test = base.extend<{ db: FakeDb; lang: 'ru' | 'en' | null }>({
  lang: ['ru', { option: true }],
  context: async ({ context, lang }, use) => {
    if (lang)
      await context.addInitScript((l) => {
        try {
          if (!localStorage.getItem('cj-lang')) localStorage.setItem('cj-lang', l)
        } catch {
          /* нет хранилища */
        }
      }, lang)
    await use(context)
  },
  db: async ({ page }, use) => {
    const db: FakeDb = { trades: [], imports: [], inserted: [], factors: [], aal: 'aal1', usage: { plan: 'free', trades_created: 3, trade_limit: 50 } }
    const problems: string[] = []
    page.on('pageerror', (e) => problems.push(`JS: ${e.message}`))
    page.on('console', (m) => {
      if (/Content Security Policy|Refused to/i.test(m.text())) problems.push(`CSP: ${m.text()}`)
    })
    await use(db)
    expect(problems, 'ошибки на странице').toEqual([])
  },
})
export { expect }
