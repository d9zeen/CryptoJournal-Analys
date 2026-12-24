/**
 * Что нового принесла синхронизация с биржей (показывает components/ActivityToast):
 *  - fresh — «Новая сделка»: закрыта только что или пока сайт был закрыт (владелец 24.12.2026: «чтобы приходила такая же уведа, когда приходит новая сделка»);
 *  - late — «Добавлены старые сделки» (владелец 24.12.2026: «пришёл плюс к PnL, хотя я сделок не закрывал»): синхронизация записала сегодня то,
 *    что закрыто давно, — например, сайт научился брать спот. Общий PnL меняется, а в календаре на сегодня пусто: без объяснения это похоже на ошибку.
 *
 * Старая = записана не при подключении биржи (первые сутки — загрузка всей истории, о ней говорит окно подключения) и
 *  - закрыта до того, как биржу подключили, или
 *  - раньше неё (на сутки и больше) в дневнике уже была записана более поздняя сделка этой биржи: то время синхронизация давно прошла.
 * Остальные — новые, даже если сайт неделю не открывали: сделки приходят по порядку закрытия. В первые сутки новые — только закрытые после подключения.
 */
import type { MarketType, Side } from './trade'

export type ApiTrade = {
  id: string
  symbol: string
  title: string | null
  side: Side
  exchange: string
  market_type: MarketType
  exit_at: string | null
  pnl: number | null
  created_at: string
}
export type LateGroup = { exchange: string; market: MarketType; count: number; pnl: number; from: string; to: string }
/** until — до какой записи всё показано (created_at последней) */
export type Late = { groups: LateGroup[]; count: number; until: string }
export type Fresh = { /** последние закрытые — первыми */ trades: ApiTrade[]; until: string }
export type SyncNews = { late: Late | null; fresh: Fresh | null }

const HOUR = 3600_000
const DAY = 24 * HOUR
/** Записаны с разницей меньше — одна и та же загрузка (большая история пишется пачками) */
const SAME_LOAD = HOUR

const later = (a: string, b: string) => (!a || Date.parse(b) > Date.parse(a) ? b : a)

export function syncNews(
  /** сделки по API, записанные недавно */
  recent: ApiTrade[],
  /** последняя дата закрытия среди записанных раньше них: биржа → ISO */
  lastBefore: Record<string, string | null | undefined>,
  connections: { exchange: string; created_at: string }[],
  /** что записано до этого момента (created_at), человек уже видел; null — новое пока не показываем (первый раз в этом браузере) */
  seen: { late: string; fresh: string | null },
): SyncNews {
  const kind = (t: ApiTrade): keyof SyncNews | null => {
    if (!t.exit_at) return null
    const exit = Date.parse(t.exit_at)
    const written = Date.parse(t.created_at)
    // подключения, которые были, когда сделку записали; биржу отключили или подключили заново — откуда сделка, уже не разобрать
    const linked = connections.filter((c) => c.exchange === t.exchange && Date.parse(c.created_at) <= written).map((c) => Date.parse(c.created_at))
    if (!linked.length) return null
    const loading = linked.filter((at) => written - at < DAY)
    if (loading.length) return loading.every((at) => exit >= at) ? 'fresh' : null
    const newerKnown =
      Date.parse(lastBefore[t.exchange] ?? '') - exit > DAY ||
      recent.some((o) => o.exchange === t.exchange && o.exit_at !== null && written - Date.parse(o.created_at) > SAME_LOAD && Date.parse(o.exit_at) - exit > DAY)
    return newerKnown || linked.every((at) => exit < at) ? 'late' : 'fresh'
  }

  const groups = new Map<string, LateGroup>()
  const fresh: ApiTrade[] = []
  let lateUntil = ''
  let freshUntil = ''
  for (const t of recent) {
    const unseen = { late: Date.parse(t.created_at) > Date.parse(seen.late), fresh: seen.fresh !== null && Date.parse(t.created_at) > Date.parse(seen.fresh) }
    if (!unseen.late && !unseen.fresh) continue
    const k = kind(t)
    if (!k || !unseen[k] || !t.exit_at) continue
    if (k === 'fresh') {
      freshUntil = later(freshUntil, t.created_at)
      fresh.push(t)
      continue
    }
    lateUntil = later(lateUntil, t.created_at)
    const key = `${t.exchange}|${t.market_type}`
    const g = groups.get(key)
    if (!g) groups.set(key, { exchange: t.exchange, market: t.market_type, count: 1, pnl: Number(t.pnl ?? 0), from: t.exit_at, to: t.exit_at })
    else {
      g.count++
      g.pnl += Number(t.pnl ?? 0)
      if (Date.parse(t.exit_at) < Date.parse(g.from)) g.from = t.exit_at
      if (Date.parse(t.exit_at) > Date.parse(g.to)) g.to = t.exit_at
    }
  }
  const list = [...groups.values()].sort((a, b) => b.count - a.count)
  fresh.sort((a, b) => Date.parse(b.exit_at!) - Date.parse(a.exit_at!))
  return {
    late: list.length ? { groups: list, count: list.reduce((s, g) => s + g.count, 0), until: lateUntil } : null,
    fresh: fresh.length ? { trades: fresh, until: freshUntil } : null,
  }
}
