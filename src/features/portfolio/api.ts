/**
 * Портфель (0019): цены монет, балансы, цены входа, снимки стоимости + обновление балансов с бирж.
 * Балансы бирж тянет браузер через exchange-proxy (тот же ключ «только чтение», что для сделок) и пишет функцией
 * replace_holdings — база сама проверяет, что подключение своё и в пределах тарифа. Снимок — portfolio_snapshot (не чаще раза в час).
 * На Pro Plus то же самое делает сервер каждый час (sync-worker, mode = balances), даже когда сайт закрыт.
 * Этап 2 (0020): заодно — история спотовых покупок / продаж (spot_fills) → средняя цена входа и зафиксированная прибыль.
 */
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/features/auth/AuthProvider'
import { PORTFOLIO_ONLY, cexCall, polymarketGet, useConnections, type Connection } from '@/features/connections/api'
import { useUsage } from '@/features/settings/api'
import { useIsAdmin } from '@/features/admin/api'
import { activeConnections } from '@/lib/plans'
import { errorCodeOf, toSyncError } from '@/lib/sync/run'
import { fetchBalances } from '@/lib/portfolio/balances'
import { fetchSpotFills, HISTORY_BY_PAIR, type KnownAsset } from '@/lib/portfolio/fills'
import type { CoinPlatforms } from '@/lib/portfolio/wallets'
import type { Coin, Holding, Snapshot, SpotFillLike } from '@/lib/calc/portfolio'

/** Балансы старше — обновить при открытии страницы */
export const PORTFOLIO_STALE_MS = 15 * 60_000

const COIN_PAGE = 1000

export function useCoins() {
  const { user } = useAuth()
  return useQuery({
    queryKey: ['coins'],
    enabled: Boolean(user),
    staleTime: 5 * 60_000,
    // все монеты, пачками по 1000 (Supabase больше за раз не отдаёт): монет станет больше тысячи — у лишних пропали бы цена и логотип,
    // и сумма портфеля врала бы (проверка 28.11.2026, владелец: «монет будет 1141, недоработка может стоить денег»)
    queryFn: async () => {
      const all: Coin[] = []
      for (let from = 0; ; from += COIN_PAGE) {
        const { data, error } = await supabase
          .from('coins')
          .select('id, symbol, name, rank, price, change_24h, change_7d, spark, icon, color')
          .order('rank', { ascending: true, nullsFirst: false })
          .order('id')
          .range(from, from + COIN_PAGE - 1)
        if (error) throw error
        all.push(...((data ?? []) as Coin[]))
        if (!data || data.length < COIN_PAGE || from > 50_000) return all
      }
    },
  })
}

export function useHoldings() {
  const { user } = useAuth()
  return useQuery({
    queryKey: ['holdings', user?.id],
    enabled: Boolean(user),
    queryFn: fetchHoldings,
  })
}

export async function fetchHoldings(): Promise<Holding[]> {
  const { data, error } = await supabase.from('holdings').select('id, connection_id, account, symbol, amount, value_usd, note, updated_at').limit(1000)
  if (error) throw error
  return ((data ?? []) as Holding[]).map((h) => ({ ...h, amount: Number(h.amount), value_usd: h.value_usd === null ? null : Number(h.value_usd) }))
}

export function useCosts() {
  const { user } = useAuth()
  return useQuery({
    queryKey: ['asset_costs', user?.id],
    enabled: Boolean(user),
    queryFn: fetchCosts,
  })
}

export async function fetchCosts(): Promise<Record<string, number>> {
  const { data, error } = await supabase.from('asset_costs').select('symbol, avg_price').limit(1000)
  if (error) throw error
  return Object.fromEntries(((data ?? []) as { symbol: string; avg_price: number }[]).map((r) => [r.symbol, Number(r.avg_price)])) as Record<string, number>
}

/** Снимки за последний год: пачками по 1000 (больше Supabase за раз не отдаёт) */
export function useSnapshots() {
  const { user } = useAuth()
  return useQuery({
    queryKey: ['portfolio_snapshots', user?.id],
    enabled: Boolean(user),
    queryFn: async () => {
      const since = new Date(Date.now() - 366 * 86_400_000).toISOString()
      const out: Snapshot[] = []
      for (let from = 0; from < 20_000; from += 1000) {
        const { data, error } = await supabase
          .from('portfolio_snapshots')
          .select('at, total_usd, btc_price')
          .gte('at', since)
          .order('at')
          .range(from, from + 999)
        if (error) throw error
        out.push(...((data ?? []) as Snapshot[]))
        if (!data || data.length < 1000) break
      }
      return out
    },
  })
}


// ---------- обновление балансов ----------
let refreshing: Promise<RefreshResult> | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
/** Идёт ли сейчас обновление балансов (для кнопки и мерцающего текста) */
export function useRefreshing(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => refreshing !== null,
  )
}

export type RefreshResult = { ok: number; failed: { id: string; code: string }[]; coins: number }

/** Адреса контрактов монет (coins.platforms) — нужны только кошелькам EVM / Solana */
async function loadPlatforms(): Promise<CoinPlatforms[]> {
  const { data, error } = await supabase.from('coins').select('symbol, platforms').not('platforms', 'is', null).order('rank', { ascending: true, nullsFirst: false }).limit(2000)
  if (error) throw error
  return (data ?? []) as CoinPlatforms[]
}

/** Подключения, с которых можно тянуть балансы: в пределах тарифа и с рабочим ключом */
export function portfolioConnections(conns: Connection[], plan: Parameters<typeof activeConnections>[1], admin: boolean): Connection[] {
  const active = activeConnections(conns, plan, admin)
  return conns.filter((c) => active.has(c.id) && !(errorCodeOf(c.last_error) ?? '').startsWith('KEY_'))
}

/** Балансы всех подходящих подключений → база; потом снимок стоимости. Одно обновление за раз */
export function refreshPortfolio(conns: Connection[]): Promise<RefreshResult> {
  if (refreshing) return refreshing
  refreshing = (async () => {
    const res: RefreshResult = { ok: 0, failed: [], coins: 0 }
    let platforms: Promise<CoinPlatforms[]> | null = null
    for (const c of conns) {
      try {
        const coins = PORTFOLIO_ONLY.has(c.exchange) ? await (platforms ??= loadPlatforms()) : undefined
        const items = await fetchBalances(c, { cexCall: cexCall(c.id), polymarketGet: polymarketGet(c.id), coins })
        const { data: written, error } = await supabase.rpc('replace_holdings', { p_connection: c.id, p_items: items })
        if (error) throw error
        res.ok++
        res.coins += typeof written === 'number' ? written : items.length
        await syncSpotFills(c, items.map((b) => b.symbol))
      } catch (e) {
        // старые балансы остаются — график не «падает»; код ошибки покажем у подключения
        res.failed.push({ id: c.id, code: toSyncError(e).code })
      }
    }
    await supabase.rpc('portfolio_snapshot')
    return res
  })().finally(() => {
    refreshing = null
    emit()
  })
  emit()
  return refreshing
}

function invalidatePortfolio(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: ['holdings'] })
  qc.invalidateQueries({ queryKey: ['portfolio_snapshots'] })
  qc.invalidateQueries({ queryKey: ['spot_fills'] })
}

/**
 * Этап 2 (0020): новые спотовые покупки / продажи подключения с прошлого раза → add_spot_fills (повторы база отбрасывает).
 * Первый раз — вся история, которую отдаёт биржа (Bybit — 2 года, Binance — с первой сделки, OKX — 3 месяца).
 * Ошибка здесь балансы не портит — в следующий раз догрузится.
 */
async function syncSpotFills(c: Connection, assets: string[]) {
  try {
    const [{ data: st }, { data: known }] = await Promise.all([
      supabase.from('spot_sync').select('cursor_at').eq('connection_id', c.id).maybeSingle(),
      // Binance и BingX: проданные целиком монеты тоже спрашиваем (0046; функции нет — как раньше)
      HISTORY_BY_PAIR.has(c.exchange) ? supabase.rpc('spot_assets', { p_connection: c.id }) : { data: null },
    ])
    const r = await fetchSpotFills(c, cexCall(c.id), {
      cursor: (st as { cursor_at: string } | null)?.cursor_at ?? null,
      assets,
      known: Array.isArray(known) ? (known as KnownAsset[]) : undefined,
    })
    if (!r) return
    const parts: typeof r.fills[] = []
    for (let i = 0; i < r.fills.length; i += 1000) parts.push(r.fills.slice(i, i + 1000))
    if (!parts.length) parts.push([])
    for (let i = 0; i < parts.length; i++) {
      const { error } = await supabase.rpc('add_spot_fills', { p_connection: c.id, p_items: parts[i], p_cursor: i === parts.length - 1 ? r.cursor : null })
      if (error) return
    }
  } catch {
    /* биржа не отдала историю — в следующий раз */
  }
}

/** Вся история спотовых покупок / продаж пачками по 1000 — из неё средняя цена входа (costBasis) */
export function useSpotFills() {
  const { user } = useAuth()
  return useQuery({
    queryKey: ['spot_fills', user?.id],
    enabled: Boolean(user),
    queryFn: fetchAllSpotFills,
  })
}

export async function fetchAllSpotFills(): Promise<SpotFillLike[]> {
  const out: SpotFillLike[] = []
  for (let from = 0; from < 200_000; from += 1000) {
    const { data, error } = await supabase
      .from('spot_fills')
      .select('asset, quote, side, qty, price, fee, fee_asset, at')
      .order('id')
      .range(from, from + 999)
    if (error) throw error
    const rows = (data ?? []) as SpotFillLike[]
    out.push(...rows.map((f) => ({ ...f, qty: Number(f.qty), price: Number(f.price), fee: Number(f.fee) })))
    if (rows.length < 1000) break
  }
  return out
}

/** Подключения для портфеля с учётом тарифа */
export function usePortfolioConnections() {
  const query = useConnections()
  const { data: all = [], isSuccess } = query
  const { data: usage } = useUsage()
  const { data: isAdmin } = useIsAdmin()
  return { conns: usage ? portfolioConnections(all, usage.plan, Boolean(isAdmin)) : [], all, ready: isSuccess && Boolean(usage), query }
}

export function useRefreshPortfolio() {
  const qc = useQueryClient()
  const { conns } = usePortfolioConnections()
  return useMutation({
    mutationFn: () => refreshPortfolio(conns),
    onSettled: () => invalidatePortfolio(qc),
  })
}

/** Открыли «Портфель»: балансы старше 15 минут (или их ещё нет) — обновить один раз сами */
export function useAutoRefreshPortfolio(holdings: Holding[] | undefined) {
  const qc = useQueryClient()
  const { conns, ready } = usePortfolioConnections()
  const done = useRef(false)
  useEffect(() => {
    if (done.current || !ready || !holdings || !conns.length) return
    const stale = conns.some((c) => {
      const mine = holdings.filter((h) => h.connection_id === c.id)
      const newest = Math.max(0, ...mine.map((h) => Date.parse(h.updated_at)))
      return !mine.length || Date.now() - newest > PORTFOLIO_STALE_MS
    })
    done.current = true
    if (!stale) {
      // балансы свежие — только снимок (база сама пропустит, если он был меньше часа назад)
      void supabase.rpc('portfolio_snapshot').then(() => qc.invalidateQueries({ queryKey: ['portfolio_snapshots'] }))
      return
    }
    void refreshPortfolio(conns).finally(() => invalidatePortfolio(qc))
  }, [ready, holdings, conns, qc])
}

// ---------- монеты вручную и цены входа ----------
export function useAddManual() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (v: { symbol: string; amount: number; note?: string | null }) => {
      const { error } = await supabase.from('holdings').insert({ account: 'manual', symbol: v.symbol, amount: v.amount, note: v.note || null })
      if (error) throw error
      await supabase.rpc('portfolio_snapshot')
    },
    onSuccess: () => invalidatePortfolio(qc),
  })
}

export function useUpdateManual() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (v: { id: string; amount: number }) => {
      const { error } = await supabase.from('holdings').update({ amount: v.amount }).eq('id', v.id)
      if (error) throw error
    },
    onSuccess: () => invalidatePortfolio(qc),
  })
}

export function useDeleteManual() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('holdings').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: () => invalidatePortfolio(qc),
  })
}

/** Цена входа по монете: число — сохранить, null — убрать */
export function useSetCost() {
  const qc = useQueryClient()
  const { user } = useAuth()
  return useMutation({
    mutationFn: async (v: { symbol: string; avgPrice: number | null }) => {
      const { error } =
        v.avgPrice === null
          ? await supabase.from('asset_costs').delete().eq('symbol', v.symbol)
          : await supabase.from('asset_costs').upsert({ user_id: user!.id, symbol: v.symbol, avg_price: v.avgPrice }, { onConflict: 'user_id,symbol' })
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['asset_costs'] }),
  })
}
