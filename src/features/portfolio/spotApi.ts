/**
 * История спотовых покупок / продаж и балансы одного подключения: нужны «Портфелю» (api.ts) и синхронизации сделок
 * (connections/api.ts — спот по API становится сделками, lib/portfolio/spotTrades.ts). Отдельный файл — без зависимости от подключений.
 */
import { supabase } from '@/lib/supabase'
import { heldAmounts, type Holding } from '@/lib/calc/portfolio'
import { fetchBalances } from '@/lib/portfolio/balances'
import { fetchSpotFills, HISTORY_BY_PAIR, type KnownAsset } from '@/lib/portfolio/fills'
import type { StoredSpotFill } from '@/lib/portfolio/spotTrades'
import type { CexCall } from '@/lib/sync/cex'

type Conn = { id: string; exchange: string; api_key: string }

export async function fetchHoldings(): Promise<Holding[]> {
  const { data, error } = await supabase.from('holdings').select('id, connection_id, account, symbol, amount, value_usd, note, updated_at').limit(1000)
  if (error) throw error
  return ((data ?? []) as Holding[]).map((h) => ({ ...h, amount: Number(h.amount), value_usd: h.value_usd === null ? null : Number(h.value_usd) }))
}

/**
 * Этап 2 (0020): новые спотовые покупки / продажи подключения с прошлого раза → add_spot_fills (повторы база отбрасывает).
 * Первый раз — вся история, которую отдаёт биржа (Bybit — 2 года, Binance — с первой сделки, OKX — 3 месяца).
 * Ошибка здесь балансы не портит — в следующий раз догрузится.
 */
export async function syncSpotFills(c: Conn, call: CexCall, assets: string[]): Promise<void> {
  try {
    const [{ data: st }, { data: known }] = await Promise.all([
      supabase.from('spot_sync').select('cursor_at').eq('connection_id', c.id).maybeSingle(),
      // Binance и BingX: проданные целиком монеты тоже спрашиваем (0046; функции нет — как раньше)
      HISTORY_BY_PAIR.has(c.exchange) ? supabase.rpc('spot_assets', { p_connection: c.id }) : { data: null },
    ])
    const r = await fetchSpotFills(c, call, {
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

export async function fetchAllSpotFills(): Promise<StoredSpotFill[]> {
  const out: StoredSpotFill[] = []
  for (let from = 0; from < 200_000; from += 1000) {
    const { data, error } = await supabase
      .from('spot_fills')
      .select('connection_id, external_id, asset, quote, side, qty, price, fee, fee_asset, at')
      .order('id')
      .range(from, from + 999)
    if (error) throw error
    const rows = (data ?? []) as StoredSpotFill[]
    out.push(...rows.map((f) => ({ ...f, qty: Number(f.qty), price: Number(f.price), fee: Number(f.fee) })))
    if (rows.length < 1000) break
  }
  return out
}

/** Для синхронизации сделок: новое с биржи + вся записанная история. Монеты для Binance / BingX — с последнего баланса */
export async function loadSpotFills(c: Conn, call: CexCall): Promise<StoredSpotFill[]> {
  const mine = HISTORY_BY_PAIR.has(c.exchange) ? (await fetchHoldings()).filter((h) => h.connection_id === c.id).map((h) => h.symbol) : []
  await syncSpotFills(c, call, mine)
  return fetchAllSpotFills()
}

/** Для синхронизации сделок: свежий баланс этого подключения → сколько каждой монеты сейчас всего */
export async function refreshHeld(c: Conn, call: CexCall): Promise<Record<string, number>> {
  const { error } = await supabase.rpc('replace_holdings', { p_connection: c.id, p_items: await fetchBalances(c, { cexCall: call }) })
  if (error) throw error
  return heldAmounts(await fetchHoldings())
}
