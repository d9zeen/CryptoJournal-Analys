/**
 * Фильтры и сортировка списка сделок (всё — по уже загруженным сделкам, без запросов к базе).
 * Быстрые фильтры (поиск по паре, Long / Short, Плюс / Минус, сетап) всегда видны над таблицей;
 * остальные (ошибка, эмоция, биржа, статус) — за кнопкой «Фильтры». Всё хранится в адресе (?side=long&result=win…),
 * чтобы ссылка открывала тот же вид.
 */
import type { TradeWithTags } from '@/types/db'
import type { MarketType, Side } from '@/lib/calc/trade'
import { outcomeOf } from '@/lib/calc/stats'
import { tradeDate } from '@/lib/tradeDate'

/** Вкладки рынка над списком (владелец 09.12.2026: «фьючи, опционы, спот»): фьючерсы = USDT-фьючерсы + Coin-M */
export type MarketTab = '' | 'futures' | 'option' | 'spot' | 'prediction'
export const MARKET_TABS: Exclude<MarketTab, ''>[] = ['futures', 'option', 'spot', 'prediction']
export const marketTabOf = (m: MarketType | string): Exclude<MarketTab, ''> =>
  m === 'option' ? 'option' : m === 'spot' ? 'spot' : m === 'prediction' ? 'prediction' : 'futures'

export type TradeFilters = {
  /** вкладка рынка; '' — все */
  market: MarketTab
  exchange: string
  side: '' | Side
  /** win — в плюс, loss — в минус (по PnL; открытые сделки не попадают) */
  result: '' | 'win' | 'loss'
  status: '' | 'open' | 'closed'
  setupId: string
  tagId: string
  emotionId: string
  symbol: string
}

export const EMPTY_FILTERS: TradeFilters = { market: '', exchange: '', side: '', result: '', status: '', setupId: '', tagId: '', emotionId: '', symbol: '' }

export function applyFilters(trades: TradeWithTags[], f: TradeFilters): TradeWithTags[] {
  const sym = f.symbol.trim().toUpperCase()
  return trades.filter((tr) => {
    const pnl = tr.pnl === null ? null : Number(tr.pnl)
    return (
      (!f.market || marketTabOf(tr.market_type) === f.market) &&
      (!f.exchange || tr.exchange === f.exchange) &&
      (!f.side || tr.side === f.side) &&
      (!f.result || (pnl !== null && outcomeOf({ pnl, even: tr.even }) === f.result)) &&
      (!f.status || (f.status === 'open' ? tr.exit_at === null : tr.exit_at !== null)) &&
      (!f.setupId || tr.setup_id === f.setupId) &&
      (!f.tagId || tr.trade_mistakes.some((m) => m.tag_id === f.tagId)) &&
      (!f.emotionId || tr.emotion_id === f.emotionId) &&
      (!sym || tr.symbol.includes(sym) || (tr.title ?? '').toUpperCase().includes(sym))
    )
  })
}

/** включён ли хоть один фильтр (вкладка рынка — не фильтр: «Сбросить» её не трогает) */
export function hasActiveFilters(f: TradeFilters): boolean {
  return Object.entries(f).some(([k, v]) => k !== 'market' && Boolean(v))
}

/** Сколько включено фильтров за кнопкой «Фильтры» (быстрые — поиск, сторона, результат, сетап — не считаем: они и так видны) */
export function hiddenFiltersCount(f: TradeFilters): number {
  return [f.exchange, f.status, f.tagId, f.emotionId].filter(Boolean).length
}

/* ---------- Адрес страницы ---------- */

const PARAM: Record<keyof TradeFilters, string> = {
  market: 'market',
  exchange: 'exchange',
  side: 'side',
  result: 'result',
  status: 'status',
  setupId: 'setup',
  tagId: 'mistake',
  emotionId: 'emotion',
  symbol: 'q',
}

export type SortKey = 'date' | 'symbol' | 'size' | 'pnl' | 'r' | 'duration'
export type SortDir = 'asc' | 'desc'
export type Sort = { key: SortKey; dir: SortDir }
/** по умолчанию — дата сделки (закрытие, у открытой — вход), новые сверху */
export const DEFAULT_SORT: Sort = { key: 'date', dir: 'desc' }
const SORT_KEYS: SortKey[] = ['date', 'symbol', 'size', 'pnl', 'r', 'duration']

/** ?side=long&result=win&setup=…&q=btc&sort=pnl&dir=asc → фильтры и сортировка (неизвестные значения — игнорируем) */
export function fromParams(p: URLSearchParams): { filters: TradeFilters; sort: Sort } {
  const get = (k: keyof TradeFilters) => p.get(PARAM[k]) ?? ''
  const side = get('side')
  const result = get('result')
  const status = get('status')
  const market = get('market') as MarketTab
  const key = p.get('sort') as SortKey | null
  return {
    filters: {
      market: (MARKET_TABS as string[]).includes(market) ? market : '',
      exchange: get('exchange'),
      side: side === 'long' || side === 'short' ? side : '',
      result: result === 'win' || result === 'loss' ? result : '',
      status: status === 'open' || status === 'closed' ? status : '',
      setupId: get('setupId'),
      tagId: get('tagId'),
      emotionId: get('emotionId'),
      symbol: get('symbol'),
    },
    sort: key && SORT_KEYS.includes(key) ? { key, dir: p.get('dir') === 'asc' ? 'asc' : 'desc' } : DEFAULT_SORT,
  }
}

/** Записать фильтры и сортировку в адрес; прочие параметры (например, ?day=) не трогаем */
export function toParams(base: URLSearchParams, f: TradeFilters, sort: Sort): URLSearchParams {
  const p = new URLSearchParams(base)
  for (const k of Object.keys(PARAM) as (keyof TradeFilters)[]) {
    if (f[k]) p.set(PARAM[k], f[k])
    else p.delete(PARAM[k])
  }
  if (sort.key === DEFAULT_SORT.key && sort.dir === DEFAULT_SORT.dir) {
    p.delete('sort')
    p.delete('dir')
  } else {
    p.set('sort', sort.key)
    p.set('dir', sort.dir)
  }
  return p
}

/* ---------- Наборы фильтров (0049) ---------- */

/** Вид списка одной строкой — то, что хранит набор. '' — ничего не включено */
export const viewQuery = (f: TradeFilters, sort: Sort): string => toParams(new URLSearchParams(), { ...f, symbol: f.symbol.trim() }, sort).toString()

/** Один и тот же вид: порядок и незнакомые параметры не важны */
export function sameView(a: string, b: string): boolean {
  const norm = (q: string) => {
    const { filters, sort } = fromParams(new URLSearchParams(q))
    return viewQuery({ ...filters, symbol: filters.symbol.toUpperCase() }, sort)
  }
  return norm(a) === norm(b)
}

/** Набор → фильтры и сортировка. Сетап, ошибку или эмоцию с тех пор удалили — без них: иначе список пустой, а почему — не видно */
export function fromView(query: string, lists: Record<'setupId' | 'tagId' | 'emotionId', { id: string }[] | undefined>): { filters: TradeFilters; sort: Sort } {
  const { filters, sort } = fromParams(new URLSearchParams(query))
  for (const k of ['setupId', 'tagId', 'emotionId'] as const) if (lists[k] && !lists[k].some((x) => x.id === filters[k])) filters[k] = ''
  return { filters, sort }
}

/* ---------- Сортировка ---------- */

/** Время в сделке, мс; открытая сделка — null */
/**
 * Сколько длилась сделка. null — неизвестно: сделка открыта или время открытия не пришло
 * (Bybit по API в «Закрытом P&L» отдаёт только время закрытия — открытие = закрытие; показывать «< 1 мин» было бы неправдой).
 */
export function durationMs(tr: Pick<TradeWithTags, 'entry_at' | 'exit_at'>): number | null {
  if (!tr.exit_at) return null
  const ms = Date.parse(tr.exit_at) - Date.parse(tr.entry_at)
  return Number.isFinite(ms) && ms > 0 ? ms : null
}

const sortValue = (tr: TradeWithTags, key: SortKey): number | string | null => {
  switch (key) {
    case 'date':
      return tradeDate(tr)
    case 'symbol':
      return (tr.title ?? tr.symbol).toUpperCase()
    case 'size':
      return tr.size_usd === null ? null : Number(tr.size_usd)
    case 'pnl':
      return tr.pnl === null ? null : Number(tr.pnl)
    case 'r':
      return tr.r_multiple === null ? null : Number(tr.r_multiple)
    case 'duration':
      return durationMs(tr)
  }
}

/** Сортировка по колонке; пустые значения (открытая сделка, нет R) — всегда в конце; при равенстве — новые сверху */
export function sortTrades(trades: TradeWithTags[], sort: Sort): TradeWithTags[] {
  const sign = sort.dir === 'asc' ? 1 : -1
  return trades
    .map((tr) => ({ tr, v: sortValue(tr, sort.key) }))
    .sort((a, b) => {
      if (a.v === null || b.v === null) return a.v === b.v ? tradeDate(b.tr).localeCompare(tradeDate(a.tr)) : a.v === null ? 1 : -1
      const c = typeof a.v === 'string' ? a.v.localeCompare(b.v as string) : a.v - (b.v as number)
      return c !== 0 ? sign * c : tradeDate(b.tr).localeCompare(tradeDate(a.tr))
    })
    .map((x) => x.tr)
}
