/**
 * «Старые» сделки с биржи (владелец 24.12.2026: «пришёл плюс к PnL, хотя я сделок не закрывал»): синхронизация записала сегодня то,
 * что закрыто давно, — например, сайт научился брать спот. Общий PnL меняется, а в календаре на сегодня пусто: без объяснения это похоже на ошибку.
 * Здесь — какие сделки считать старыми; показывает components/ActivityToast.
 *
 * Старая = записана не при подключении биржи (первые сутки — загрузка всей истории, о ней говорит окно подключения) и
 *  - закрыта до того, как биржу подключили, или
 *  - раньше неё (на сутки и больше) в дневнике уже была записана более поздняя сделка этой биржи: то время синхронизация давно прошла.
 * Обычная новая сделка сюда не попадает, даже если сайт неделю не открывали: сделки приходят по порядку закрытия.
 */
import type { MarketType } from './trade'

export type ApiTrade = { exchange: string; market_type: MarketType; exit_at: string | null; pnl: number | null; created_at: string }
export type LateGroup = { exchange: string; market: MarketType; count: number; pnl: number; from: string; to: string }
export type Late = { groups: LateGroup[]; count: number; /** до какой записи всё показано (created_at последней) */ until: string }

const HOUR = 3600_000
const DAY = 24 * HOUR
/** Записаны с разницей меньше — одна и та же загрузка (большая история пишется пачками) */
const SAME_LOAD = HOUR

export function lateTrades(
  /** сделки по API, записанные недавно */
  recent: ApiTrade[],
  /** последняя дата закрытия среди записанных раньше них: биржа → ISO */
  lastBefore: Record<string, string | null | undefined>,
  connections: { exchange: string; created_at: string }[],
): Late | null {
  const groups = new Map<string, LateGroup>()
  let until = ''
  for (const t of recent) {
    if (!t.exit_at) continue
    const exit = Date.parse(t.exit_at)
    const written = Date.parse(t.created_at)
    const linked = connections.filter((c) => c.exchange === t.exchange).map((c) => Date.parse(c.created_at))
    // биржу отключили — откуда сделка, уже не разобрать
    if (!linked.length || linked.some((at) => written >= at && written - at < DAY)) continue
    const newerKnown =
      Date.parse(lastBefore[t.exchange] ?? '') - exit > DAY ||
      recent.some((o) => o.exchange === t.exchange && o.exit_at !== null && written - Date.parse(o.created_at) > SAME_LOAD && Date.parse(o.exit_at) - exit > DAY)
    if (!newerKnown && !linked.every((at) => exit < at)) continue
    if (!until || written > Date.parse(until)) until = t.created_at
    const key = `${t.exchange}|${t.market_type}`
    const g = groups.get(key)
    if (!g) groups.set(key, { exchange: t.exchange, market: t.market_type, count: 1, pnl: Number(t.pnl ?? 0), from: t.exit_at, to: t.exit_at })
    else {
      g.count++
      g.pnl += Number(t.pnl ?? 0)
      if (exit < Date.parse(g.from)) g.from = t.exit_at
      if (exit > Date.parse(g.to)) g.to = t.exit_at
    }
  }
  const list = [...groups.values()].sort((a, b) => b.count - a.count)
  return list.length ? { groups: list, count: list.reduce((s, g) => s + g.count, 0), until } : null
}
