/**
 * История спота подключения в браузере: докачать новые покупки / продажи (spot_fills, 0020) и отдать её всю —
 * из неё «Портфель» считает среднюю цену, а синхронизация собирает сделки дневника (lib/sync/spot.ts, 24.12.2026).
 */
import { supabase } from '@/lib/supabase'
import { fetchBalances, type Balance } from '@/lib/portfolio/balances'
import { HISTORY_BY_PAIR, SPOT_HISTORY, fetchSpotFills, type KnownAsset } from '@/lib/portfolio/fills'
import type { CexCall } from '@/lib/sync/cex'
import type { SpotHistory, StoredFill } from '@/lib/sync/spot'

type Conn = { id: string; exchange: string; api_key: string }

/** Binance и BingX отдают историю только по одной паре — десятки запросов: сами спрашиваем не чаще раза в час */
const BY_PAIR_MS = 60 * 60_000

/** Подключения, у которых вся записанная история уже превращена в сделки (в этой вкладке) */
const done = new Set<string>()
/** Сделки не записались — в следующий раз прочитать историю заново */
export const forgetSpot = (id: string) => void done.delete(id)

/** Загрузки, которые идут сейчас: «Портфель» и синхронизация часто просят одно и то же разом */
const loading = new Map<string, Promise<boolean>>()

/**
 * Новые спотовые покупки / продажи подключения с прошлого раза → add_spot_fills (повторы база отбрасывает).
 * Первый раз — вся история, которую отдаёт биржа (Bybit — 2 года, Binance — с первой сделки, OKX — 3 месяца).
 * assets — монеты на балансе (нужны только HISTORY_BY_PAIR). Ошибка здесь балансы и сделки не портит — в следующий раз догрузится.
 * true — история в базе полная; false — оборвалась: могла записаться часть, сделки по ней собирать нельзя.
 */
export function syncSpotFills(c: Conn, call: CexCall, assets: () => string[] | Promise<string[]>, minAgeMs = 0): Promise<boolean> {
  const running = loading.get(c.id) ?? loadSpotFills(c, call, assets, minAgeMs).finally(() => loading.delete(c.id))
  loading.set(c.id, running)
  return running
}

async function loadSpotFills(c: Conn, call: CexCall, assets: () => string[] | Promise<string[]>, minAgeMs: number): Promise<boolean> {
  const byPair = HISTORY_BY_PAIR.has(c.exchange)
  try {
    const { data: st } = await supabase.from('spot_sync').select('cursor_at').eq('connection_id', c.id).maybeSingle()
    const cursor = (st as { cursor_at: string } | null)?.cursor_at ?? null
    if (byPair && cursor && Date.now() - Date.parse(cursor) < minAgeMs) return true
    // проданные целиком монеты тоже спрашиваем (0046; функции нет — как раньше)
    const { data: known } = byPair ? await supabase.rpc('spot_assets', { p_connection: c.id }) : { data: null }
    const r = await fetchSpotFills(c, call, { cursor, assets: byPair ? await assets() : [], known: Array.isArray(known) ? (known as KnownAsset[]) : undefined })
    if (!r) return true
    const parts: typeof r.fills[] = []
    for (let i = 0; i < r.fills.length; i += 1000) parts.push(r.fills.slice(i, i + 1000))
    if (!parts.length) parts.push([])
    for (let i = 0; i < parts.length; i++) {
      const { data: added, error } = await supabase.rpc('add_spot_fills', { p_connection: c.id, p_items: parts[i], p_cursor: i === parts.length - 1 ? r.cursor : null })
      if (error) return false
      if (added) forgetSpot(c.id)
    }
    return true
  } catch {
    return false // биржа не отдала историю — в следующий раз
  }
}

/** Вся записанная история подключения, пачками по 1000 */
async function fetchFills(id: string): Promise<StoredFill[]> {
  const out: StoredFill[] = []
  for (let from = 0; from < 200_000; from += 1000) {
    const { data, error } = await supabase
      .from('spot_fills')
      .select('external_id, asset, quote, side, qty, price, fee, fee_asset, at')
      .eq('connection_id', id)
      .order('id')
      .range(from, from + 999)
    if (error) throw error
    const rows = (data ?? []) as StoredFill[]
    out.push(...rows.map((f) => ({ ...f, qty: Number(f.qty), price: Number(f.price), fee: Number(f.fee) })))
    if (rows.length < 1000) break
  }
  return out
}

/** Для syncSpotTrades: докачать новое и отдать историю; с прошлого раза в этой вкладке ничего не добавилось — null */
export async function spotHistory(c: Conn, call: CexCall): Promise<SpotHistory | null> {
  if (!SPOT_HISTORY.has(c.exchange)) return null
  let asked = 0
  let got: Promise<Balance[]> | null = null
  const balances = () => {
    if (!got) {
      asked = Date.now()
      got = fetchBalances(c, { cexCall: call })
    }
    return got
  }
  const complete = await syncSpotFills(c, call, async () => (await balances()).map((b) => b.symbol), BY_PAIR_MS)
  if (!complete || done.has(c.id)) return null
  done.add(c.id)
  const fills = await fetchFills(c.id)
  if (!fills.length) return null
  // что ушло с биржи без продажи, видно по балансам; пусто, не ответили или после них была ещё сделка — судить нельзя
  const items = await balances().catch(() => [])
  if (!items.length || fills.some((f) => Date.parse(f.at) >= asked)) return { fills, held: null }
  const held: Record<string, number> = {}
  for (const b of items) held[b.symbol] = (held[b.symbol] ?? 0) + b.amount
  return { fills, held }
}
