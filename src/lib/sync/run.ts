/**
 * Синхронизация одного подключения — общий движок для браузера и сервера (sync-worker по расписанию).
 * Всё внешнее (запросы к бирже, база) передаётся снаружи в deps: в браузере — с правами пользователя,
 * на сервере — с правами service_role. Так логика одна и покрыта одними тестами.
 */
import type { TwinCandidate } from '@/lib/import/twins'
import { rMultiple, riskUsd, round } from '@/lib/calc/trade'
import { planImport } from '@/lib/import/plan'
import type { ImportedTrade, ParsedRow } from '@/lib/import/types'
import { BYBIT_HISTORY_DAYS, BybitError, DAY, OPTION_LOOKBACK_DAYS, checkBybitKey, fetchBybitOptions, fetchBybitTrades, fillBybitEntryTimes, findBybitEntryTimes, type BybitCall, type EntryQuery } from './bybit'
import { fetchLighterTrades } from './lighter'
import { addHlFunding, fetchHlFills, hlFillsToTrades } from './hyperliquid'
import { fetchPmClosed, pmDirectGet, pmDistinct, pmPositionToTrade, pmReentries, type PmChange, type PmGet, type PmStored } from './polymarket'
import { ExchangeError, type CexCall, type CexModule } from './cex'
import { bingxModule } from './bingx'
import { okxModule } from './okx'
import { bitgetModule } from './bitget'
import { binanceModule } from './binance'
import { feePrices, fillsOf, spotChanges, spotDeals, spotStarts, type SpotDeal, type SpotHistory } from './spot'

/** Биржи с ключом API, кроме Bybit (у него свой путь — с датой окончания ключа) */
export const CEX_MODULES: Record<string, CexModule> = { bingx: bingxModule, okx: okxModule, bitget: bitgetModule, binance: binanceModule }

export type SyncConnection = {
  id: string
  exchange: string
  label: string | null
  api_key: string
  cursor_at: string | null
  /** прошлая синхронизация — поиск входа у старых сделок идёт только в первую за сутки (UTC) */
  last_sync_at?: string | null
  /** прошлая ошибка или пометка: «PARTIAL | пары» держится, пока человек сам не нажмёт «Обновить» (тогда здесь null) */
  last_error?: string | null
}

/** Закрытым не раньше скольких дней назад сделкам Bybit дописывать время входа */
export const ENTRY_FIX_DAYS = 365

export type SyncResult = {
  found: number
  inserted: number
  overLimit: number
  /** Lighter: длинная история грузится частями — загружено до этого времени (мс), остальное в следующий заход; нет — загружено всё */
  until?: number
  /** Lighter: пары, где данные биржи не сошлись и позиция пропущена */
  skipped?: string[]
  /** Polymarket: у стольких записанных сделок обновлён итог — новых может не быть, а списки обновить нужно */
  updated?: number
}

/** Lighter: сколько подряд грузим длинную историю за одну синхронизацию (у серверной функции время ограничено) */
export const HISTORY_BUDGET_MS = 60_000

export type SyncDeps = {
  /** запросы к бирже (Bybit, BingX, OKX, Bitget, Binance), подписанные ключом подключения; только чтение */
  cexCall: CexCall
  fetchFn?: typeof fetch
  /** запросы к Polymarket Data API (по умолчанию — напрямую; из браузера — через exchange-proxy) */
  polymarketGet?: PmGet
  /** external_id сделок этой биржи, которые уже есть у пользователя */
  existingIds: (exchange: string, ids: string[]) => Promise<Set<string>>
  /** какие из этих сделок человек удалил в дневнике: номер → когда удалил (0042) — их не возвращаем */
  deletedIds?: (exchange: string, ids: string[]) => Promise<Map<string, string>>
  /** та же сделка, уже записанная с другим номером (файлом, а теперь по API) — lib/import/twins.ts */
  twins?: (exchange: string, trades: TwinCandidate[]) => Promise<Set<string>>
  /** сколько сделок ещё можно создать в этом месяце (null — без лимита) */
  remaining: () => Promise<number | null>
  /** записать сделки (одна запись в «Истории импортов») */
  insert: (args: { exchange: string; filename: string; trades: ImportedTrade[] }) => Promise<{ inserted: number; error: unknown | null }>
  /** после синхронизации: с какого места продолжать и ошибка (null — без ошибки) */
  touch: (cursorIso: string | null, error: string | null) => Promise<void>
  /** дата окончания ключа (Bybit отключает ключи без IP через 90 дней) */
  setKeyExpiry?: (iso: string | null) => Promise<void>
  /** номер аккаунта на бирже (0025: один аккаунт — одно подключение); ошибки здесь синхронизацию не ломают */
  setAccountUid?: (uid: string) => Promise<void>
  /** Bybit (20.12.2026): уже записанные сделки, у которых вход = выход (время открытия не знали), с exit_at не раньше since */
  sameTimeTrades?: (exchange: string, sinceIso: string) => Promise<EntryQuery[]>
  /** дописать им время входа; менять только если вход всё ещё = выход (was) — правку руками не трогаем */
  fixEntryTimes?: (exchange: string, items: { external_id: string; entry_at: string; was: string }[]) => Promise<void>
  /** Polymarket: как записаны эти сделки — чтобы заметить, что позицию открыли и закрыли ещё раз */
  storedTrades?: (exchange: string, ids: string[]) => Promise<PmStored[]>
  /** и обновить их итог; менять, только если записанный выход всё ещё прежний (was) */
  updateTrades?: (exchange: string, items: PmChange[]) => Promise<void>
  /** спотовые покупки и продажи этого подключения, уже докачанные (spot_fills); null — биржа историю спота не отдаёт или нового нет */
  spotHistory?: () => Promise<SpotHistory | null>
  /** HISTORY_BUDGET_MS для тестов */
  budgetMs?: number
  now?: () => number
}

/** Ошибка подключения / синхронизации — код для текста в i18n (connections.errors) */
export class SyncError extends Error {
  constructor(
    public code: string,
    public detail = '',
  ) {
    super(code)
  }
}

/** Ошибки Bybit, понятные человеку */
function bybitErrorCode(e: BybitError): string {
  if ([10003, 10004, 33004].includes(e.code)) return 'KEY_INVALID'
  if (e.code === 10005) return 'KEY_NO_PERMISSION'
  if (e.code === 10010) return 'KEY_IP'
  if (e.code === 10006 || e.code === 10018) return 'RATE_LIMIT'
  return 'EXCHANGE'
}

export function toSyncError(e: unknown): SyncError {
  if (e instanceof SyncError) return e
  if (e instanceof BybitError) return new SyncError(bybitErrorCode(e), `${e.code}: ${e.message}`)
  if (e instanceof ExchangeError) return new SyncError(e.kind, e.detail)
  const msg = e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : String(e)
  if (msg.includes('FREE_LIMIT_REACHED')) return new SyncError('FREE_LIMIT')
  if (/HL_HTTP|PM_HTTP|fetch|network/i.test(msg)) return new SyncError('EXCHANGE_DOWN', msg)
  return new SyncError('UNKNOWN', msg)
}

/** Код ошибки из last_error («KEY_INVALID | 10003: …») */
export const errorCodeOf = (lastError: string | null) => (lastError ? lastError.split(' | ')[0] : null)

/** 0x1234…abcd / ключ: первые и последние символы */
export const shortKey = (key: string) => (key.length > 12 ? `${key.slice(0, 6)}…${key.slice(-4)}` : key)

/** Bybit: уже записанные сделки без времени входа — ищем вход раз в сутки (не нашли — не гоняем биржу при каждом обновлении). Сбой не страшен */
async function fixOldEntries(conn: SyncConnection, deps: SyncDeps, now: number) {
  const day = (ms: number) => Math.floor(ms / DAY)
  if (!deps.sameTimeTrades || !deps.fixEntryTimes || !conn.last_sync_at || day(Date.parse(conn.last_sync_at)) === day(now)) return
  try {
    const old = await deps.sameTimeTrades(conn.exchange, new Date(now - ENTRY_FIX_DAYS * DAY).toISOString())
    const starts = await findBybitEntryTimes(deps.cexCall as BybitCall, old, now)
    const fixes = old.flatMap((x) => (starts.has(x.external_id) ? [{ external_id: x.external_id, entry_at: new Date(starts.get(x.external_id)!).toISOString(), was: x.exit_at }] : []))
    if (fixes.length) await deps.fixEntryTimes(conn.exchange, fixes)
  } catch {
    /* в следующий раз */
  }
}

/** Записать новые из этих сделок: дубли, двойники и лимит тарифа — как при импорте файла */
async function save(conn: SyncConnection, deps: SyncDeps, found: ImportedTrade[], now: number): Promise<SyncResult> {
  // одна и та же сделка могла прийти дважды (окна, страницы) — оставляем одну
  const byId = new Map(found.map((t) => [t.external_id, t]))
  const trades = [...byId.values()]
  const existing = await deps.existingIds(conn.exchange, trades.map((t) => t.external_id))
  // удалённую в дневнике не возвращаем. Закрылась уже после удаления — это новая сделка с тем же номером (Polymarket: тот же исход ещё раз)
  if (deps.deletedIds)
    for (const [id, at] of await deps.deletedIds(conn.exchange, trades.map((t) => t.external_id)))
      if (Date.parse(byId.get(id)?.exit_at ?? '') <= Date.parse(at)) existing.add(id)
  if (deps.twins) for (const id of await deps.twins(conn.exchange, trades.filter((t) => !existing.has(t.external_id)))) existing.add(id)
  const rows: ParsedRow[] = trades.map((trade, i) => ({ line: i + 2, trade, error: null, warnings: [] }))
  const plan = planImport(rows, existing, await deps.remaining())
  // Bybit: новая сделка из долгой позиции — вход ищем дальше назад (первая загрузка и так читает всю историю)
  if (conn.exchange === 'bybit' && conn.cursor_at) {
    const long = plan.toInsert.filter((t) => t.entry_at === t.exit_at) as (ImportedTrade & { exit_at: string })[]
    const starts = await findBybitEntryTimes(deps.cexCall as BybitCall, long, now)
    for (const t of long) if (starts.has(t.external_id)) t.entry_at = new Date(starts.get(t.external_id)!).toISOString()
  }
  let inserted = 0
  if (plan.toInsert.length) {
    const res = await deps.insert({ exchange: conn.exchange, filename: `API · ${conn.label ?? shortKey(conn.api_key)}`, trades: plan.toInsert })
    inserted = res.inserted
    if (res.error) throw res.error
  }
  return { found: trades.length, inserted, overLimit: plan.counts.overLimit }
}

/** Polymarket: исходы, которые открыли и закрыли ещё раз (pmReentries). Смотрим закрытые после прошлой синхронизации, при новом подключении — все */
async function findReentries(conn: SyncConnection, deps: SyncDeps, trades: ImportedTrade[]) {
  if (!deps.storedTrades || !deps.updateTrades) return { trades, changes: [] }
  const since = conn.cursor_at ? Date.parse(conn.cursor_at) - 2 * DAY : 0
  const ids = trades.filter((t) => Date.parse(t.exit_at) >= since).map((t) => t.external_id)
  return ids.length ? pmReentries(trades, await deps.storedTrades(conn.exchange, ids)) : { trades, changes: [] }
}

/**
 * Binance: сделки, записанные до 23.12.2026, — комиссия, списанная в BNB, считалась нулём, и PnL был завышен.
 * Перечитали историю заново (курсора нет — его один раз сбрасывает миграция 0047) — дописываем недостающую комиссию.
 * Только если сделка та же самая и отличается ровно комиссией: правку руками не трогаем.
 */
async function findFeeFixes(conn: SyncConnection, deps: SyncDeps, trades: ImportedTrade[]): Promise<PmChange[]> {
  if (conn.exchange !== 'binance' || conn.cursor_at || !deps.storedTrades || !deps.updateTrades || !trades.length) return []
  const byId = new Map(trades.map((t) => [t.external_id, t]))
  const near = (a: unknown, b: number, tol: number) => a !== null && Math.abs(Number(a) - b) <= tol
  return (await deps.storedTrades(conn.exchange, [...byId.keys()])).flatMap((s) => {
    const t = byId.get(s.external_id)
    if (!t || !s.exit_at || s.pnl_manual || s.pnl === null || s.fee === undefined) return []
    const missing = t.fee - Number(s.fee)
    const same =
      Date.parse(s.exit_at) === Date.parse(t.exit_at) &&
      near(s.entry_price, t.entry_price, t.entry_price * 1e-8) &&
      near(s.exit_price, t.exit_price, t.exit_price * 1e-8) &&
      near(s.size_usd, t.size_usd, 0.01)
    if (!same || missing < 1e-6 || !near(s.pnl, t.pnl + missing, 1e-6)) return []
    const r = rMultiple(t.pnl, riskUsd({ entryPrice: t.entry_price, sizeUsd: t.size_usd, stopLoss: s.stop_loss === null ? null : Number(s.stop_loss) }))
    return [{ external_id: t.external_id, was: s.exit_at, set: { fee: t.fee, pnl: t.pnl, r_multiple: r === null ? null : round(r, 4) } }]
  })
}

/**
 * Lighter: длинная история — отрезками от старых сделок к новым. Каждый отрезок сразу записан и двигает курсор,
 * поэтому закрытый сайт или отказ биржи посередине ничего не теряют. Не успели за HISTORY_BUDGET_MS — until: до какого времени загружено.
 */
async function syncLighter(conn: SyncConnection, deps: SyncDeps, now: number, noted: Set<string>): Promise<SyncResult> {
  const started = Date.now()
  const total: SyncResult = { found: 0, inserted: 0, overLimit: 0 }
  const skipped = new Set<string>()
  let cursor = conn.cursor_at ? Date.parse(conn.cursor_at) : null
  let hint: number | undefined
  for (;;) {
    // Перечитываем край окна: последние агрегаты могут дополниться исполнениями.
    const part = await fetchLighterTrades(deps.cexCall, conn.api_key, cursor === null ? 0 : cursor - 60_000, now, hint)
    const res = await save(conn, deps, part.trades, now)
    total.found += res.found
    total.inserted += res.inserted
    total.overLimit += res.overLimit
    for (const s of part.skipped) {
      skipped.add(s)
      noted.add(s)
    }
    const full = res.overLimit > 0
    await deps.touch(full ? null : new Date(part.cursor).toISOString(), partialNote(noted))
    if (skipped.size) total.skipped = [...skipped]
    if (full || part.done) return total
    cursor = part.cursor
    hint = part.next
    if (Date.now() - started >= (deps.budgetMs ?? HISTORY_BUDGET_MS)) return { ...total, until: cursor }
  }
}

const PARTIAL = 'PARTIAL | '
const partialNote = (pairs: Set<string>) => (pairs.size ? `${PARTIAL}${[...pairs].join(', ')}`.slice(0, 500) : null)

/** Скачать новые сделки подключения и записать их (дубли и лимит — как при импорте файла) */
export async function runSync(conn: SyncConnection, deps: SyncDeps): Promise<SyncResult> {
  const now = (deps.now ?? Date.now)()
  // пары, о пропущенных позициях которых человек ещё не видел (Lighter)
  const noted = new Set(conn.last_error?.startsWith(PARTIAL) ? conn.last_error.slice(PARTIAL.length).split(', ') : [])
  try {
    if (conn.exchange === 'lighter') return await syncLighter(conn, deps, now, noted)
    let trades: ImportedTrade[]
    let nextCursor: number | null
    let stopped: ExchangeError | undefined
    let changes: PmChange[] = []
    if (conn.exchange === 'bybit') {
      // ключ всё ещё «только чтение» и когда он истекает
      const call = deps.cexCall as BybitCall
      const info = await checkBybitKey(call)
      if (!info.readOnly) throw new SyncError('KEY_NOT_READONLY')
      await deps.setKeyExpiry?.(info.expiresAt)
      if (info.uid) await deps.setAccountUid?.(info.uid).catch(() => undefined)
      // с запасом в 2 дня: Bybit может отдать закрытие чуть позже, дубли всё равно отсеются
      const cursorFrom = conn.cursor_at ? Date.parse(conn.cursor_at) - 2 * DAY : now - BYBIT_HISTORY_DAYS * DAY
      const from = Math.max(now - BYBIT_HISTORY_DAYS * DAY, cursorFrom)
      trades = await fetchBybitTrades(call, from, now)
      nextCursor = now
      // время входа — по исполнениям; биржа не ответила — сделки всё равно запишутся (вход = выход, как раньше)
      try {
        await fillBybitEntryTimes(call, trades, from, now, Boolean(conn.cursor_at))
      } catch {
        /* в следующий раз */
      }
      // опционы (09.12.2026): позиции из исполнений — смотрим минимум 30 дней назад; открытая позиция держит курсор на своём начале.
      // Сбой опционов (биржа не дала, функция ещё старая) не роняет фьючерсы — загрузятся в следующий раз
      try {
        const optFrom = Math.max(now - BYBIT_HISTORY_DAYS * DAY, Math.min(from, now - OPTION_LOOKBACK_DAYS * DAY))
        const opt = await fetchBybitOptions(call, optFrom, now, now)
        trades = [...trades, ...opt.trades]
        if (opt.openStarts.length) nextCursor = Math.min(now, ...opt.openStarts)
      } catch {
        /* опционы — в следующий раз */
      }
    } else if (CEX_MODULES[conn.exchange]) {
      const m = CEX_MODULES[conn.exchange]
      const info = await m.check(deps.cexCall)
      if (!info.readOnly) throw new SyncError('KEY_NOT_READONLY')
      if (info.expiresAt !== undefined) await deps.setKeyExpiry?.(info.expiresAt)
      if (info.uid) await deps.setAccountUid?.(info.uid).catch(() => undefined)
      const from = conn.cursor_at ? Date.parse(conn.cursor_at) - m.overlapMs : now - m.historyDays * DAY
      const res = await m.fetch(deps.cexCall, Math.max(from, now - m.historyDays * DAY), now, deps.fetchFn)
      trades = res.trades
      nextCursor = res.cursor
      stopped = res.error
      changes = await findFeeFixes(conn, deps, trades)
    } else if (conn.exchange === 'hyperliquid') {
      const from = conn.cursor_at ? Date.parse(conn.cursor_at) : 0
      const res = hlFillsToTrades(await fetchHlFills(conn.api_key, from, deps.fetchFn))
      trades = res.trades
      // фандинг — только новым: уже записанные каждый раз не пересчитываем
      const known = await deps.existingIds(conn.exchange, trades.map((t) => t.external_id))
      await addHlFunding(conn.api_key, trades.filter((t) => !known.has(t.external_id)), deps.fetchFn)
      nextCursor = res.cursor
    } else if (conn.exchange === 'evm' || conn.exchange === 'solana') {
      // кошелёк — только монеты для «Портфеля» (lib/portfolio/wallets.ts), сделок нет
      trades = []
      nextCursor = now
    } else if (conn.exchange === 'polymarket') {
      // закрытые позиции целиком (их немного); повторы отсекаются по id
      const positions = await fetchPmClosed(deps.polymarketGet ?? pmDirectGet(deps.fetchFn), conn.api_key)
      trades = positions.flatMap((p) => {
        const t = pmPositionToTrade(p)
        return t ? [t] : []
      })
      ;({ trades, changes } = await findReentries(conn, deps, pmDistinct(trades)))
      nextCursor = now
    } else {
      throw new SyncError('UNSUPPORTED')
    }

    const res = await save(conn, deps, trades, now)
    if (conn.exchange === 'bybit') await fixOldEntries(conn, deps, now)
    if (changes.length) await deps.updateTrades?.(conn.exchange, changes)
    // биржа отказала посередине: загруженное записано, ошибку показываем, курсор на месте
    if (stopped) throw stopped
    // не всё влезло в лимит Free — курсор не двигаем: остальное подтянется в следующем месяце
    await deps.touch(res.overLimit > 0 || nextCursor === null ? null : new Date(nextCursor).toISOString(), null)
    return changes.length ? { ...res, updated: changes.length } : res
  } catch (e) {
    const err = toSyncError(e)
    // временный отказ пройдёт сам — пометку о пропущенных позициях он не стирает
    const note = err.code === 'RATE_LIMIT' || err.code === 'EXCHANGE_DOWN' ? partialNote(noted) : null
    await deps.touch(null, note ?? `${err.code}${err.detail ? ` | ${err.detail}` : ''}`.slice(0, 500))
    throw err
  }
}

/**
 * Монеты уходили на кошелёк и возвращались — границы сделок по одной монете могли сдвинуться. Сделка, которая пересекается по времени
 * с другой записанной по той же монете, считала бы те же продажи второй раз: такую не пишем. Отдаёт номера остальных.
 */
async function withoutOverlap(conn: SyncConnection, deps: SyncDeps, history: SpotHistory, deals: SpotDeal[]): Promise<Set<string>> {
  const all = new Set(deals.map((d) => d.trade.external_id))
  if (!deals.length || !deps.storedTrades) return all
  const lastExit = new Map<string, number>()
  for (const d of deals) lastExit.set(d.coin, Math.max(lastExit.get(d.coin) ?? 0, Date.parse(d.trade.exit_at)))
  // записанные сделки этих монет: номер сделки — её первая покупка
  const starts = new Map(spotStarts(history).filter((b) => b.at < (lastExit.get(b.coin) ?? 0)).map((b) => [b.id, b]))
  const found = await deps.existingIds(conn.exchange, [...starts.keys()])
  const spans = (found.size ? await deps.storedTrades(conn.exchange, [...found]) : []).flatMap((s) => {
    const b = starts.get(s.external_id)
    return b && s.exit_at ? [{ ...b, to: Date.parse(s.exit_at) }] : []
  })
  return new Set(
    deals
      .filter((d) => !spans.some((x) => x.coin === d.coin && x.id !== d.trade.external_id && x.at < Date.parse(d.trade.exit_at) && x.to > Date.parse(d.trade.entry_at)))
      .map((d) => d.trade.external_id),
  )
}

/**
 * Спот (24.12.2026): покупки и продажи с биржи → сделки дневника (lib/sync/spot.ts). Отдельно от runSync и после него:
 * сбой здесь фьючерсы не роняет, в следующий раз история прочитается заново — вся, поэтому курсора нет.
 */
export async function syncSpotTrades(conn: SyncConnection, deps: SyncDeps): Promise<SyncResult> {
  const none: SyncResult = { found: 0, inserted: 0, overLimit: 0 }
  const history = await deps.spotHistory?.()
  if (!history?.fills.length) return none
  const now = (deps.now ?? Date.now)()
  // сначала без цен BNB: их спрашиваем только для новых сделок
  const all = spotDeals(history, conn.exchange)
  if (!all.length) return none
  const ids = (list: SpotDeal[]) => list.map((d) => d.trade.external_id)
  const known = await deps.existingIds(conn.exchange, ids(all))
  // записанная сделка продолжилась (продали остаток) — смотрим закрытые после прошлой синхронизации, с запасом
  const since = conn.last_sync_at ? Date.parse(conn.last_sync_at) - 30 * DAY : 0
  const recent = all.filter((d) => known.has(d.trade.external_id) && Date.parse(d.trade.exit_at) >= since)
  const stored = recent.length && deps.storedTrades && deps.updateTrades ? await deps.storedTrades(conn.exchange, ids(recent)) : []
  const grown = new Set(spotChanges(recent, stored).map((c) => c.external_id))

  const wanted = await withoutOverlap(conn, deps, history, all.filter((d) => grown.has(d.trade.external_id) || !known.has(d.trade.external_id)))
  if (!wanted.size) return { ...none, found: all.length }

  // теперь — те же сделки с комиссиями третьей монетой в долларах
  const picked = (list: SpotDeal[]) => list.filter((d) => wanted.has(d.trade.external_id))
  const priced = picked(spotDeals(history, conn.exchange, await feePrices(fillsOf(history, picked(all)), deps.fetchFn)))
  const res = await save(conn, deps, priced.filter((d) => !grown.has(d.trade.external_id)).map((d) => d.trade), now)
  const changes = spotChanges(priced.filter((d) => grown.has(d.trade.external_id)), stored)
  if (changes.length) await deps.updateTrades?.(conn.exchange, changes)
  return { ...res, found: all.length, ...(changes.length ? { updated: changes.length } : {}) }
}

/** Итог синхронизации вместе со спотом */
export const withSpot = (r: SyncResult, spot: SyncResult): SyncResult => {
  const updated = (r.updated ?? 0) + (spot.updated ?? 0)
  return { ...r, found: r.found + spot.found, inserted: r.inserted + spot.inserted, overLimit: r.overLimit + spot.overLimit, ...(updated ? { updated } : {}) }
}
