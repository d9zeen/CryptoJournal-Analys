/**
 * Подключения бирж (как у TradeZella): сделки подтягиваются сами.
 *  - Bybit, Binance, OKX, BingX, Bitget: ключ API «только чтение» (у OKX и Bitget — с кодовой фразой);
 *    запросы подписывает серверная функция exchange-proxy (секрет в браузер не попадает).
 *  - Hyperliquid: только адрес кошелька; история открыта, запросы идут напрямую в api.hyperliquid.xyz.
 *  - Polymarket: только адрес кошелька; закрытые позиции через exchange-proxy (без ключей).
 * Найденные сделки проходят тот же путь, что импорт файла: проверка дублей → лимит Free → запись в «Историю импортов».
 */
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { FunctionRegion } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/features/auth/AuthProvider'
import { checkBybitKey, type BybitCall, type EntryQuery } from '@/lib/sync/bybit'
import type { CexCall } from '@/lib/sync/cex'
import { pmPositionToTrade, type PmChange, type PmGet, type PmStored } from '@/lib/sync/polymarket'
import { CEX_MODULES, SyncError, errorCodeOf, runSync, syncSpotTrades, toSyncError, withSpot, type SyncDeps, type SyncResult } from '@/lib/sync/run'
import { fetchDeletedIds, fetchExistingIds, fetchTwinIds, runImport } from '@/features/import/api'
import { forgetSpot, spotHistory } from '@/features/portfolio/spotSync'
import { invalidateTrades } from '@/lib/queryClient'
import { useUsage } from '@/features/settings/api'
import { activeConnections } from '@/lib/plans'
import { useIsAdmin } from '@/features/admin/api'
import { markSynced } from '@/lib/arrivals'
import { finishActivity, startActivity } from '@/lib/activity'
import { exchangeName } from '@/lib/exchanges'

export { SyncError, errorCodeOf, shortKey, type SyncResult } from '@/lib/sync/run'

/** Bybit по API (до 20.12.2026): фьючерсные сделки, у которых вход = выход — время открытия не знали (lib/sync/run.ts дописывает) */
async function fetchSameTimeTrades(exchange: string, sinceIso: string) {
  const { data, error } = await supabase
    .from('trades')
    .select('external_id, symbol, market_type, entry_at, exit_at, entry_price')
    .eq('exchange', exchange)
    .in('market_type', ['linear', 'inverse'])
    .like('external_id', 'o:%')
    .gte('exit_at', sinceIso)
    .order('exit_at', { ascending: false })
    .limit(1000)
  if (error) throw error
  return (data as (EntryQuery & { entry_at: string })[]).filter((r) => Date.parse(r.entry_at) === Date.parse(r.exit_at))
}

/** Дописать время входа: только если вход всё ещё = выход (правку руками не трогаем) */
async function fixEntryTimes(exchange: string, items: { external_id: string; entry_at: string; was: string }[]) {
  for (const it of items) {
    const { error } = await supabase.from('trades').update({ entry_at: it.entry_at }).eq('exchange', exchange).eq('external_id', it.external_id).eq('entry_at', it.was)
    if (error) throw error
  }
}

/** Polymarket: как записаны эти сделки (их немного — только закрытые после прошлой синхронизации) */
async function fetchStoredTrades(exchange: string, ids: string[]): Promise<PmStored[]> {
  const out: PmStored[] = []
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await supabase
      .from('trades')
      .select('external_id, entry_price, exit_price, exit_at, size_usd, fee, pnl, pnl_manual, stop_loss')
      .eq('exchange', exchange)
      .in('external_id', ids.slice(i, i + 100))
    if (error) throw error
    out.push(...(data as PmStored[]))
  }
  return out
}

/** Новый итог — только если записанный выход всё ещё прежний и PnL не правили руками */
async function updateTrades(exchange: string, items: PmChange[]) {
  for (const it of items) {
    const { error } = await supabase.from('trades').update(it.set).eq('exchange', exchange).eq('external_id', it.external_id).eq('exit_at', it.was).eq('pnl_manual', false)
    if (error) throw error
  }
}

export type Connection = {
  id: string
  exchange: string
  label: string | null
  api_key: string
  last_sync_at: string | null
  cursor_at: string | null
  last_error: string | null
  /** когда истекает ключ (Bybit без привязки к IP — через 90 дней) */
  key_expires_at: string | null
  created_at: string
}

/** Биржи, которые умеем подключать: cex — ключ API, wallet — адрес кошелька */
export const CONNECTABLE = [
  { id: 'bybit', kind: 'cex' },
  { id: 'binance', kind: 'cex' },
  { id: 'okx', kind: 'cex' },
  { id: 'bingx', kind: 'cex' },
  { id: 'bitget', kind: 'cex' },
  { id: 'hyperliquid', kind: 'wallet' },
  { id: 'lighter', kind: 'wallet' },
  { id: 'polymarket', kind: 'wallet' },
  { id: 'evm', kind: 'wallet' },
  { id: 'solana', kind: 'wallet' },
] as const

export type LighterAccount = { index: number; main: boolean }

export async function lighterAccounts(address: string): Promise<LighterAccount[]> {
  const wallet = address.trim().toLowerCase()
  if (!/^0x[0-9a-f]{40}$/.test(wallet)) throw new SyncError('BAD_WALLET')
  const accounts = new Map<number, LighterAccount>()
  const seen = new Set<string>()
  let cursor = ''
  do {
    const { data, error } = await supabase.functions.invoke('exchange-proxy', {
      body: { path: 'accountsByL1Address', address: wallet, cursor },
      region: FunctionRegion.EuCentral1,
    })
    if (data?.code === 429) throw new SyncError('RATE_LIMIT')
    if (error || data?.code !== 200 || !Array.isArray(data.accounts)) throw new SyncError('EXCHANGE_DOWN')
    for (const a of data.accounts) accounts.set(a.index, a)
    cursor = data.next_cursor
    if (seen.has(cursor)) throw new SyncError('EXCHANGE_DOWN')
    seen.add(cursor)
  } while (cursor)
  if (!accounts.size) throw new SyncError('LIGHTER_EMPTY')
  return [...accounts.values()].sort((a, b) => Number(b.main) - Number(a.main) || a.index - b.index)
}

/** Кошельки только для «Портфеля» (0021): сделок нет, после подключения — монеты кошелька */
export const PORTFOLIO_ONLY: ReadonlySet<string> = new Set(['evm', 'solana'])

/** Адрес кошелька как его хранит база: EVM — в нижнем регистре, Solana — как есть */
export const walletKey = (exchange: string, address: string) => (exchange === 'solana' ? address.trim() : address.trim().toLowerCase())
export type ConnectableId = (typeof CONNECTABLE)[number]['id']

/** Биржи, у ключа которых есть кодовая фраза (Passphrase) — как и в базе (add_exchange_connection, 0018) */
export const NEEDS_PASSPHRASE: ReadonlySet<string> = new Set(['okx', 'bitget'])

/** Как часто подтягивать сами, пока сайт открыт */
export const AUTO_SYNC_MS = 15 * 60_000

export function useConnections() {
  const { user } = useAuth()
  return useQuery({
    queryKey: ['connections', user?.id],
    enabled: Boolean(user),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('exchange_connections')
        .select('id, exchange, label, api_key, last_sync_at, cursor_at, last_error, key_expires_at, created_at')
        .order('created_at')
      if (error) throw error
      return data as Connection[]
    },
  })
}

/** Запрос к бирже через серверную функцию (подпись ключом пользователя; только адреса для чтения) */
export function cexCall(connectionId: string): CexCall {
  return async (path, params) => {
    const { data, error } = await supabase.functions.invoke('exchange-proxy', {
      body: { connectionId, path, params },
      region: FunctionRegion.EuCentral1, // Bybit и Binance не работают из США: запросы — из Франкфурта
    })
    if (error) {
      // у ошибки функции тело с кодом (NOT_ALLOWED, EXCHANGE_HTTP…)
      let code = 'PROXY'
      try {
        const body = await (error as { context?: Response }).context?.json()
        if (body?.error) code = String(body.error)
      } catch {
        /* тело не JSON */
      }
      throw new SyncError(code === 'EXCHANGE_HTTP' ? 'EXCHANGE_DOWN' : code === 'PLAN_REQUIRED' ? 'PLAN_REQUIRED' : 'PROXY', code)
    }
    return data
  }
}

/** Polymarket Data API через серверную функцию (у Polymarket нет разрешения на запросы со сторонних сайтов) */
export function polymarketGet(connectionId: string): PmGet {
  return async (path, params) => {
    const { data, error } = await supabase.functions.invoke('exchange-proxy', { body: { connectionId, path, params } })
    if (error) throw new SyncError('EXCHANGE_DOWN', 'PROXY')
    return data
  }
}

/** Демо Polymarket: закрытые позиции публичного кошелька → сделки (в дневник не пишутся) */
export function usePolymarketDemo(enabled: boolean) {
  return useQuery({
    queryKey: ['polymarketDemo'],
    enabled,
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.functions.invoke('exchange-proxy', { body: { demo: true, path: '/v2/positions' } })
      if (error) throw new SyncError('EXCHANGE_DOWN', 'PROXY')
      const items = Array.isArray(data) ? data : ((data as { data?: unknown[] })?.data ?? [])
      return (items as Record<string, unknown>[]).flatMap((p) => {
        const t = pmPositionToTrade(p)
        return t ? [t] : []
      })
    },
  })
}

/** Синхронизации, которые идут прямо сейчас: одно подключение не качаем дважды (кнопка + авто) */
const inFlight = new Map<string, Promise<SyncResult>>()
const syncListeners = new Set<() => void>()
const emitSyncing = () => syncListeners.forEach((l) => l())
const subscribeSyncing = (cb: () => void) => {
  syncListeners.add(cb)
  return () => void syncListeners.delete(cb)
}

/** Какие подключения синхронизируются прямо сейчас (id через запятую — стабильная строка для useSyncExternalStore) */
export function useSyncingIds(): Set<string> {
  const ids = useSyncExternalStore(subscribeSyncing, () => [...inFlight.keys()].sort().join(','))
  return new Set(ids ? ids.split(',') : [])
}

/** Идёт ли синхронизация этого подключения прямо сейчас (кнопка «Обновить», первая после подключения или автосинхронизация) */
export function useSyncing(id: string): boolean {
  return useSyncExternalStore(subscribeSyncing, () => inFlight.has(id))
}

/**
 * Синхронизация из браузера — с правами пользователя (RLS + 2FA).
 * announce — показать в окошке фоновых загрузок (кнопка «Обновить» и первая после подключения; автосинхронизация — тихо)
 */
/**
 * Когда подключение последний раз синхронизировалось в этой вкладке. Автосинхронизация берёт last_sync_at из кэша —
 * сразу после подключения он ещё пустой, и та же история качалась второй раз (лишние запросы к бирже).
 */
const doneAt = new Map<string, number>()
/** только что подключили — первую загрузку делает окно подключения («Мост»), автосинхронизация её не перехватывает */
const firstSyncPending = new Set<string>()

/**
 * Lighter: длинная история грузится частями. Подключения, у которых загружено ещё не всё (id → до какого времени, мс):
 * автосинхронизация продолжает их сразу, не дожидаясь 15 минут.
 */
const unfinished = new Map<string, number>()

/** До какого времени загружена история, если она ещё догружается (null — загружена вся) */
export function useLoadedUntil(id: string): number | null {
  return useSyncExternalStore(subscribeSyncing, () => unfinished.get(id) ?? null)
}

export function syncConnection(conn: Connection, remaining: () => Promise<number | null>, announce = false): Promise<SyncResult> {
  const activityId = `sync:${conn.id}`
  const show = () => announce && startActivity({ id: activityId, kind: 'sync', label: [exchangeName(conn.exchange, ''), conn.label].filter(Boolean).join(' · ') })
  const running = inFlight.get(conn.id)
  if (running) {
    // уже качается (например, автосинхронизация успела начать первой) — показываем в окошке ту же загрузку
    if (announce) {
      show()
      running.then(
        (r) => finishActivity(activityId, { inserted: r.inserted }),
        () => finishActivity(activityId, { error: true }),
      )
    }
    return running
  }
  show()
  // нажали «Обновить» сами — пометку о пропущенных позициях видели: старую не держим
  const target = { ...conn, last_error: announce ? null : conn.last_error }
  const call = cexCall(conn.id)
  const deps: SyncDeps = {
    cexCall: call,
    polymarketGet: polymarketGet(conn.id),
    existingIds: fetchExistingIds,
    deletedIds: fetchDeletedIds,
    twins: fetchTwinIds,
    remaining,
    insert: ({ exchange, filename, trades }) => runImport({ exchange, filename, rowsTotal: trades.length, trades, source: 'api' }),
    touch: async (cursor, error) => {
      await supabase.rpc('touch_exchange_connection', { p_id: conn.id, p_cursor: cursor, p_error: error })
    },
    setKeyExpiry: async (iso) => {
      await supabase.rpc('set_connection_key_expiry', { p_id: conn.id, p_expires: iso })
    },
    setAccountUid: async (uid) => {
      await supabase.rpc('set_connection_account', { p_id: conn.id, p_uid: uid })
    },
    sameTimeTrades: fetchSameTimeTrades,
    fixEntryTimes,
    storedTrades: fetchStoredTrades,
    updateTrades,
    spotHistory: () => spotHistory(conn, call),
  }
  const p = runSync(target, deps)
    // спот — после остальных сделок: его сбой их не отменяет, история прочитается в следующий раз
    .then((r) =>
      syncSpotTrades(target, deps).then(
        (spot) => withSpot(r, spot),
        () => {
          forgetSpot(conn.id)
          return r
        },
      ),
    )
    .then(
      (r) => {
        if (r.until === undefined) unfinished.delete(conn.id)
        else unfinished.set(conn.id, r.until)
        if (announce) finishActivity(activityId, { inserted: r.inserted })
        return r
      },
      (e) => {
        unfinished.delete(conn.id) // ошибка — ждём, как обычно
        if (announce) finishActivity(activityId, { error: true })
        throw e
      },
    )
    .finally(() => {
      inFlight.delete(conn.id)
      firstSyncPending.delete(conn.id)
      doneAt.set(conn.id, Date.now())
      emitSyncing()
    })
  inFlight.set(conn.id, p)
  emitSyncing()
  return p
}

function invalidateAll(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: ['connections'] })
  invalidateTrades(qc)
  qc.invalidateQueries({ queryKey: ['usage'] })
  qc.invalidateQueries({ queryKey: ['imports'] })
  qc.invalidateQueries({ queryKey: ['spot_fills'] })
}

async function remainingTrades(): Promise<number | null> {
  const { data } = await supabase.rpc('get_my_usage').single()
  const u = data as { trades_created: number; trade_limit: number | null } | null
  return u && u.trade_limit !== null ? Math.max(0, u.trade_limit - u.trades_created) : null
}

/** Подключить биржу. Ключ API: сразу проверяем у биржи, что он рабочий и только для чтения, иначе удаляем подключение */
export function useAddConnection() {
  const qc = useQueryClient()
  return useMutation({
    gcTime: 0, // секреты не нужны в кэше после закрытия формы
    mutationFn: async (args: {
      exchange: ConnectableId
      apiKey: string
      secret?: string
      passphrase?: string
      label?: string
      /** шаги для анимации «мост»: ключ сохранён → права проверены (только чтение) */
      onStage?: (stage: 'added' | 'checked') => void
    }) => {
      const { data: id, error } = await supabase.rpc('add_exchange_connection', {
        p_exchange: args.exchange,
        p_api_key: args.apiKey.trim(),
        p_secret: args.secret?.trim() || null,
        p_label: args.label?.trim() || null,
        // кодовую фразу не обрезаем: пробелы по краям могут быть её частью
        ...(NEEDS_PASSPHRASE.has(args.exchange) ? { p_passphrase: args.passphrase || null } : {}),
      })
      if (error) throw error
      const connId = id as string
      args.onStage?.('added')
      const mod = CEX_MODULES[args.exchange]
      if (args.exchange === 'bybit' || mod) {
        try {
          const call = cexCall(connId)
          const info = mod ? await mod.check(call) : await checkBybitKey(call as BybitCall)
          if (!info.readOnly) throw new SyncError('KEY_NOT_READONLY')
          if (info.expiresAt !== undefined) await supabase.rpc('set_connection_key_expiry', { p_id: connId, p_expires: info.expiresAt })
          // один аккаунт биржи — одно подключение (0025): тот же аккаунт другим ключом посчитал бы деньги и сделки дважды.
          // Другие ошибки (функции ещё нет в базе) подключение не ломают
          if (info.uid) {
            const { error: dup } = await supabase.rpc('set_connection_account', { p_id: connId, p_uid: info.uid })
            if (dup && /DUPLICATE_ACCOUNT/.test(dup.message)) throw new SyncError('DUPLICATE_ACCOUNT')
          }
        } catch (e) {
          await supabase.rpc('delete_exchange_connection', { p_id: connId })
          throw toSyncError(e)
        }
      }
      args.onStage?.('checked')
      if (!PORTFOLIO_ONLY.has(args.exchange)) {
        firstSyncPending.add(connId)
        window.setTimeout(() => firstSyncPending.delete(connId), 120_000) // на всякий случай: первая загрузка так и не началась
      }
      return connId
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['connections'] }),
  })
}

export function useDeleteConnection() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.rpc('delete_exchange_connection', { p_id: id })
      if (error) throw error
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['connections'] }),
  })
}

export function useSyncConnection() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (conn: Connection) => syncConnection(conn, remainingTrades, true),
    onSuccess: (r) => {
      if (r.inserted > 0) markSynced()
    },
    onSettled: () => invalidateAll(qc),
  })
}

/**
 * Автосинхронизация: при открытии сайта и каждые 15 минут, пока он открыт.
 * Подключения, которые недавно синхронизировались или сломаны (ключ отозван), не трогаем.
 */
export function useAutoSync() {
  const { user } = useAuth()
  const qc = useQueryClient()
  const { data: conns } = useConnections()
  const { data: usage } = useUsage()
  const { data: isAdmin } = useIsAdmin()
  const plan = usage?.plan
  const running = useRef(false)

  useEffect(() => {
    if (!user || !conns?.length || !plan) return
    const tick = async () => {
      if (running.current || document.visibilityState === 'hidden') return
      const active = activeConnections(conns, plan, Boolean(isAdmin))
      const due = conns.filter((c) => {
        const code = errorCodeOf(c.last_error)
        if (code && code.startsWith('KEY_')) return false // сломанный ключ — ждём, пока человек поправит
        if (!active.has(c.id)) return false // не по тарифу (Polymarket на Pro, сверх лимита, тариф закончился) — на паузе
        if (unfinished.has(c.id)) return !inFlight.has(c.id) // длинная история догружается без паузы
        if (firstSyncPending.has(c.id) || inFlight.has(c.id) || Date.now() - (doneAt.get(c.id) ?? 0) < AUTO_SYNC_MS) return false // только что качали в этой вкладке
        return !c.last_sync_at || Date.now() - Date.parse(c.last_sync_at) > AUTO_SYNC_MS
      })
      if (!due.length) return
      due.sort((a, b) => Number(unfinished.has(a.id)) - Number(unfinished.has(b.id))) // длинная история не держит остальные биржи
      running.current = true
      let changed = false
      let refresh = false
      try {
        for (const c of due) {
          try {
            const r = await syncConnection(c, remainingTrades)
            changed ||= r.inserted > 0
            refresh ||= Boolean(r.updated) // новых сделок нет, но у записанных новый итог
          } catch {
            refresh = true // ошибка сохранена в подключении; до неё часть сделок могла записаться
          }
        }
      } finally {
        running.current = false
        if (changed) {
          markSynced() // №12: новые сделки в списке раздвинут его и вспыхнут
          invalidateAll(qc)
        }
        else if (refresh) invalidateAll(qc)
        else qc.invalidateQueries({ queryKey: ['connections'] })
      }
    }
    void tick()
    const id = window.setInterval(() => void tick(), 60_000)
    return () => window.clearInterval(id)
  }, [user, conns, qc, plan, isAdmin])
}
