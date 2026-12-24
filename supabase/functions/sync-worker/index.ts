/**
 * sync-worker — синхронизация подключения биржи на сервере, по расписанию (как TradeZella: каждые 3 часа, тариф Pro Plus).
 *
 * Кто вызывает: только база (pg_cron → public.dispatch_sync → pg_net) с секретом из Vault в заголовке x-sync-secret.
 * Из браузера вызвать нельзя: без секрета — 403 (JWT здесь не нужен, verify_jwt = false).
 * Права service_role: подключение, секрет ключа (Vault) и запись сделок — от имени владельца подключения (user_id явно).
 * Лимиты и проверки данных по-прежнему делает база (триггеры на trades).
 *
 * После сделок — балансы подключения для «Портфеля» (replace_holdings_for) и снимок стоимости (portfolio_snapshot_for, 0019).
 * Кошельки EVM / Solana (0021) — сделок нет, только балансы по публичным узлам сетей (lib/portfolio/wallets.ts).
 * Спот (24.12.2026): из истории спотовых покупок и продаж (spot_fills) собираются сделки дневника — после балансов (syncSpotTrades).
 * Режим { mode: 'balances' } (cron cj-balances каждый час) — балансы, история спота (0020) и снимок; сделки — только спотовые и только если история пополнилась.
 * Логика синхронизации — общая с браузером: engine.js собирается из src/lib/sync (npm run build:functions).
 * Выкладка: Supabase → Edge Functions → sync-worker (файлы index.ts + engine.js), verify_jwt = false.
 */
import { createClient } from 'jsr:@supabase/supabase-js@2'
import { callLighter } from '../_shared/lighter.ts'
import { READ_PATHS, callExchange, fetchBalances, fetchSpotFills, HISTORY_BY_PAIR, findTwins, isCex, parseSecret, runSync, syncSpotTrades, twinRange, withSpot } from './engine.js'

const ID_CHUNK = 150
const CHUNK = 500

type Row = Record<string, unknown>
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const chunks = <T,>(arr: T[], size: number): T[][] => Array.from({ length: Math.ceil(arr.length / size) }, (_, i) => arr.slice(i * size, (i + 1) * size))

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'METHOD' }, 405)
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })

  // 1. Вызов только от базы: секрет совпадает с секретом в Vault
  const { data: ok } = await admin.rpc('sync_secret_ok', { p_secret: req.headers.get('x-sync-secret') ?? '' })
  if (ok !== true) return json({ error: 'FORBIDDEN' }, 403)

  const body = await req.json().catch(() => null)
  const connectionId = body?.connectionId
  if (typeof connectionId !== 'string') return json({ error: 'BAD_REQUEST' }, 400)

  const { data: conn } = await admin
    .from('exchange_connections')
    .select('id, user_id, exchange, label, api_key, cursor_at, last_sync_at, last_error')
    .eq('id', connectionId)
    .maybeSingle()
  if (!conn) return json({ error: 'NOT_FOUND' }, 404)
  const userId = conn.user_id as string

  // 2. Только Pro Plus (dispatch_sync уже отбирает Pro Plus — проверяем ещё раз: тариф мог закончиться)
  const { data: plan } = await admin.rpc('effective_plan', { uid: userId })
  if (plan !== 'pro_plus') return json({ skipped: 'NOT_PRO_PLUS' })
  // подключение в пределах тарифа (до 5; лишние — на паузе), как в базе (connection_active, 0016)
  const { data: active } = await admin.rpc('connection_active', { p_id: conn.id })
  if (active !== true) return json({ skipped: 'OVER_PLAN' })

  // 3. Биржи с ключом (Bybit, BingX, OKX, Bitget, Binance): подпись ключом пользователя, только адреса для чтения
  let cred: { apiKey: string; secret: string; passphrase: string | null } | null = null
  if (isCex(conn.exchange as string)) {
    const { data } = await admin.rpc('get_connection_secret', { p_id: conn.id })
    if (typeof data !== 'string') return json({ error: 'NO_SECRET' }, 500)
    cred = { apiKey: conn.api_key as string, ...parseSecret(data) }
  }
  const lighterToken = conn.exchange === 'lighter' ? await admin.rpc('get_connection_secret', { p_id: conn.id }) : null
  if (lighterToken?.error) return json({ error: 'NO_SECRET' }, 500)
  const reserve = async () => {
    const { data, error } = await admin.rpc('reserve_lighter_request')
    if (error || typeof data !== 'number') throw new Error('QUEUE')
    return data
  }
  const cexCall = async (path: string, params: Record<string, string | number>) => {
    const ex = conn.exchange as string
    if (ex === 'lighter') {
      try {
        return await callLighter(conn.api_key as string, path, params, reserve, lighterToken?.data ?? null)
      } catch {
        throw new Error('Lighter network')
      }
    }
    if (!cred || !isCex(ex) || !READ_PATHS[ex].has(path)) throw new Error('NOT_ALLOWED')
    const reply = await callExchange(ex, cred, path, params)
    if (reply.status >= 500 || reply.json === null) throw new Error(`EXCHANGE_HTTP_${reply.status} network`)
    return reply.json
  }

  const update = (patch: Row) => admin.from('exchange_connections').update(patch).eq('id', conn.id)

  // Портфель (0019): балансы этого подключения и снимок стоимости. Ошибка здесь сделки не ломает:
  // старые балансы остаются (график не «падает»), следующий запуск попробует снова
  // этап 2 (0020): новые спотовые покупки / продажи с прошлого раза → spot_fills (средняя цена входа). Ошибка — не страшно, в следующий раз
  let newFills = 0
  /** история спота в базе полная (оборвалась — могла записаться часть, сделки по ней не собираем) */
  let spotReady = false
  const syncFills = async (assets: string[]) => {
    if (!cred && conn.exchange !== 'hyperliquid') return
    try {
      const { data: st } = await admin.from('spot_sync').select('cursor_at').eq('connection_id', conn.id).maybeSingle()
      // Binance и BingX: проданные целиком монеты тоже спрашиваем (0046; функции в базе нет — как раньше)
      const { data: known } = HISTORY_BY_PAIR.has(conn.exchange as string) ? await admin.rpc('spot_assets', { p_connection: conn.id }) : { data: null }
      const r = await fetchSpotFills({ exchange: conn.exchange as string, api_key: conn.api_key as string }, cexCall, {
        cursor: (st?.cursor_at as string | undefined) ?? null,
        assets,
        known: Array.isArray(known) ? (known as { asset: string; still_open: boolean }[]) : undefined,
      })
      if (!r) return
      const parts = r.fills.length ? chunks(r.fills, 5000) : [[]]
      for (let i = 0; i < parts.length; i++) {
        const { data: added, error } = await admin.rpc('add_spot_fills_for', { p_user: userId, p_connection: conn.id, p_items: parts[i], p_cursor: i === parts.length - 1 ? r.cursor : null })
        if (error) return
        newFills += Number(added) || 0
      }
      spotReady = true
    } catch {
      /* биржа не отдала историю — попробуем в следующий раз */
    }
  }
  /** сколько монет на подключении сейчас и когда спросили (null — балансы не получили или пусто) */
  let held: Record<string, number> | null = null
  let heldAt = 0
  const syncBalances = async (): Promise<number | null> => {
    try {
      // кошельки (0021): монеты — только из нашего списка, по адресам контрактов
      const wallet = conn.exchange === 'evm' || conn.exchange === 'solana'
      const coins = wallet
        ? ((await admin.from('coins').select('symbol, platforms').not('platforms', 'is', null).order('rank', { ascending: true, nullsFirst: false }).limit(2000)).data ?? [])
        : undefined
      const asked = Date.now()
      const items = await fetchBalances({ exchange: conn.exchange as string, api_key: conn.api_key as string }, { cexCall, coins })
      const { data, error } = await admin.rpc('replace_holdings_for', { p_user: userId, p_connection: conn.id, p_items: items })
      if (error) return null
      heldAt = asked
      if (items.length) {
        held = {}
        for (const b of items) held[b.symbol] = (held[b.symbol] ?? 0) + b.amount
      }
      await syncFills(items.map((b) => b.symbol))
      await admin.rpc('portfolio_snapshot_for', { p_user: userId })
      return data as number
    } catch {
      return null
    }
  }
  /** вся записанная история спота подключения — из неё собираются сделки */
  const loadFills = async () => {
    const out: Row[] = []
    for (let from = 0; from < 200_000; from += 1000) {
      const { data, error } = await admin
        .from('spot_fills')
        .select('external_id, asset, quote, side, qty, price, fee, fee_asset, at')
        .eq('connection_id', conn.id)
        .order('id')
        .range(from, from + 999)
      if (error) throw error
      const rows = (data ?? []) as Row[]
      out.push(...rows.map((f) => ({ ...f, qty: Number(f.qty), price: Number(f.price), fee: Number(f.fee) })))
      if (rows.length < 1000) break
    }
    return out
  }

  const target = { id: conn.id as string, exchange: conn.exchange as string, label: conn.label as string | null, api_key: conn.api_key as string, cursor_at: conn.cursor_at as string | null, last_sync_at: conn.last_sync_at as string | null, last_error: conn.last_error as string | null }
  const deps = {
    cexCall,
    // какие сделки уже есть у пользователя на этой бирже
    existingIds: async (exchange, ids) => {
      const found = new Set<string>()
      for (const part of chunks([...new Set(ids)], ID_CHUNK)) {
        const { data, error } = await admin.from('trades').select('external_id').eq('user_id', userId).eq('exchange', exchange).in('external_id', part)
        if (error) throw error
        for (const r of data as { external_id: string }[]) found.add(r.external_id)
      }
      return found
    },
    // какие из них человек удалил в дневнике (0042) — не возвращаем
    deletedIds: async (exchange, ids) => {
      const found = new Map<string, string>()
      for (const part of chunks([...new Set(ids)], ID_CHUNK)) {
        const { data, error } = await admin.from('deleted_trades').select('external_id, deleted_at').eq('user_id', userId).eq('exchange', exchange).in('external_id', part)
        if (error) throw error
        for (const r of data as { external_id: string; deleted_at: string }[]) found.set(r.external_id, r.deleted_at)
      }
      return found
    },
    // та же сделка с другим номером (файлом — а теперь по API): пара, сторона, время закрытия ±3 мин, PnL
    twins: async (exchange, list) => {
      const range = twinRange(list)
      if (!range) return new Set<string>()
      const rows: Row[] = []
      for (let from = 0; from < 200_000; from += 1000) {
        const { data, error } = await admin
          .from('trades')
          .select('external_id, symbol, side, entry_at, exit_at, pnl, entry_price, exit_price, size_usd')
          .eq('user_id', userId)
          .eq('exchange', exchange)
          .gte('exit_at', range.from)
          .lte('exit_at', range.to)
          .order('exit_at')
          .range(from, from + 999)
        if (error) throw error
        rows.push(...((data ?? []) as Row[]))
        if (!data || data.length < 1000) break
      }
      return findTwins(list, rows as never)
    },
    // Bybit (20.12.2026): сделки без времени входа (вход = выход) — дописать его по исполнениям
    sameTimeTrades: async (exchange, sinceIso) => {
      const { data, error } = await admin
        .from('trades')
        .select('external_id, symbol, market_type, entry_at, exit_at, entry_price')
        .eq('user_id', userId)
        .eq('exchange', exchange)
        .in('market_type', ['linear', 'inverse'])
        .like('external_id', 'o:%')
        .gte('exit_at', sinceIso)
        .order('exit_at', { ascending: false })
        .limit(1000)
      if (error) throw error
      return ((data ?? []) as { external_id: string; symbol: string; market_type: string; entry_price: number; entry_at: string; exit_at: string }[]).filter((r) => Date.parse(r.entry_at) === Date.parse(r.exit_at))
    },
    // только если вход всё ещё = выход: правку руками не трогаем
    fixEntryTimes: async (exchange, items) => {
      for (const it of items) {
        const { error } = await admin.from('trades').update({ entry_at: it.entry_at }).eq('user_id', userId).eq('exchange', exchange).eq('external_id', it.external_id).eq('entry_at', it.was)
        if (error) throw error
      }
    },
    // Polymarket (21.12.2026): тот же исход открыли и закрыли ещё раз — обновляем итог записанной сделки
    storedTrades: async (exchange, ids) => {
      const rows: Row[] = []
      for (const part of chunks(ids, ID_CHUNK)) {
        const { data, error } = await admin
          .from('trades')
          .select('external_id, entry_price, exit_price, exit_at, size_usd, fee, pnl, pnl_manual, stop_loss')
          .eq('user_id', userId)
          .eq('exchange', exchange)
          .in('external_id', part)
        if (error) throw error
        rows.push(...((data ?? []) as Row[]))
      }
      return rows as never
    },
    // только если выход всё ещё прежний и PnL не правили руками
    updateTrades: async (exchange, items) => {
      for (const it of items) {
        const { error } = await admin.from('trades').update(it.set).eq('user_id', userId).eq('exchange', exchange).eq('external_id', it.external_id).eq('exit_at', it.was).eq('pnl_manual', false)
        if (error) throw error
      }
    },
    remaining: async () => null, // Pro Plus — без лимита (лимит всё равно проверяет триггер в базе)
    insert: async ({ exchange, filename, trades }) => {
      const { data: rec, error: recErr } = await admin
        .from('imports')
        .insert({ user_id: userId, exchange, filename: filename.slice(0, 200), rows_total: trades.length })
        .select('id')
        .single()
      if (recErr) return { inserted: 0, error: recErr }
      const importId = (rec as { id: string }).id
      const toRow = (t: Row) => ({ ...t, id: crypto.randomUUID(), user_id: userId, source: 'api', import_id: importId })
      let inserted = 0
      let stop: unknown = null
      outer: for (const part of chunks(trades as unknown as Row[], CHUNK)) {
        const { error } = await admin.from('trades').insert(part.map(toRow))
        if (!error) {
          inserted += part.length
          continue
        }
        if (error.code !== '23505') {
          stop = error
          break
        }
        // дубль в пачке (параллельная синхронизация из браузера) — по одной
        for (const t of part) {
          const { error: one } = await admin.from('trades').insert(toRow(t))
          if (!one) inserted++
          else if (one.code !== '23505') {
            stop = one
            break outer
          }
        }
      }
      await admin.from('imports').update({ rows_imported: inserted, rows_skipped: trades.length - inserted }).eq('id', importId)
      return { inserted, error: stop }
    },
    touch: async (cursor, error) => {
      await update({ last_sync_at: new Date().toISOString(), ...(cursor ? { cursor_at: cursor } : {}), last_error: error })
    },
    setKeyExpiry: async (iso) => {
      await update({ key_expires_at: iso })
    },
    // номер аккаунта биржи (0025); тот же аккаунт уже подключён другим ключом — уникальный индекс не даст записать, это не ошибка синхронизации
    setAccountUid: async (uid) => {
      await update({ account_uid: uid })
    },
    // спот: что ушло с биржи без продажи, видно по балансам; после них была ещё сделка — судить нельзя
    spotHistory: async () => {
      const fills = await loadFills()
      return { fills: fills as never, held: fills.some((f) => Date.parse(f.at as string) >= heldAt) ? null : held }
    },
  }
  /** сделки со спота; сбой не страшен — история в базе, прочитаем в следующий раз */
  const spotTrades = async () => {
    if (!spotReady) return { found: 0, inserted: 0, overLimit: 0 }
    try {
      return await syncSpotTrades(target, deps)
    } catch {
      return { found: 0, inserted: 0, overLimit: 0 }
    }
  }

  // каждый час (cron cj-balances, mode = balances): балансы; спотовые сделки — если с прошлого раза что-то купили или продали
  if (body?.mode === 'balances') {
    const holdings = await syncBalances()
    return json({ holdings, ...(newFills ? { spot: (await spotTrades()).inserted } : {}) })
  }

  try {
    const result = await runSync(target, deps)
    const holdings = await syncBalances()
    return json({ ...withSpot(result, await spotTrades()), holdings })
  } catch (e) {
    // ошибка уже записана в подключение (last_error) — сайт её покажет
    return json({ error: (e as { code?: string }).code ?? 'UNKNOWN' })
  }
})
