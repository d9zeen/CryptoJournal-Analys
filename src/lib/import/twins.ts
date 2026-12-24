/**
 * «Двойники» сделок: одна и та же сделка, пришедшая разными путями — файлом и по API (16.11.2026, найдено у владельца).
 *
 * 1. Сделка в сделку: Bybit файлом — id «f:…» по исполнениям, по API — «o:…» по ордеру; номера разные, сделка одна.
 *    Признаки: та же пара, то же направление, время закрытия ±3 минуты (в файле — до минуты), тот же PnL (до 0,1 %).
 * 2. Куски в целую: по API Bybit отдаёт каждое частичное закрытие отдельно (JUP +310,94 и +817,55), а в файле позиция —
 *    одной строкой (+1 128,49). Признаки: куски той же пары и направления закрылись внутри целой сделки (от её открытия
 *    до закрытия ±3 мин), последний кусок — в момент закрытия целой, сумма PnL кусков = PnL целой (до 0,2 %).
 *    Работает в обе стороны: новые куски к записанной целой и новая целая к записанным кускам.
 * Каждая записанная сделка «гасит» новые только один раз: две настоящие одинаковые сделки подряд не склеятся.
 * Двойники — это РАЗНЫЕ источники (id разного вида). Две сделки одного источника (обе «o:», обе «bn:») — просто похожие:
 * одна и та же пришла бы с тем же номером. Раньше вторая пропадала навсегда, если закрылась в пределах 3 минут с почти
 * тем же PnL (скальпинг, закрытие равными частями; проверка 21.12.2026). У файлов («f:», «h:» — отпечаток строки) номер зависит
 * от формата выгрузки — там дополнительно должны совпасть вход, цены и размер.
 * Спот по ключу («s:…», 24.12.2026) — двойник только файлу и записанной руками: фьючерс той же пары с похожим PnL — другая сделка.
 * Та же сделка из файла может отличаться в PnL на комиссию в BNB (в файле её цены нет) и на непродаваемые крохи — тогда сверяем вход, цены и размер.
 */
type Prices = { entry_price?: number; exit_price?: number; size_usd?: number }
export type TwinCandidate = Prices & { external_id: string; symbol: string; side: string; exit_at: string; pnl: number | null; entry_at?: string | null }
export type TwinRow = Prices & { external_id: string | null; symbol: string; side: string; exit_at: string; pnl: number | null; entry_at?: string | null }

export const TWIN_WINDOW_MS = 3 * 60_000
/** Позиция дольше этого — кусками не сравниваем (окно поиска было бы слишком большим) */
const MAX_POSITION_MS = 90 * 86_400_000

const close = (a: number | null, b: number | null, rel = 0.001) => a !== null && b !== null && Math.abs(a - b) <= Math.max(0.02, Math.abs(a) * rel)

type Item = { id: string | null; t: number; open: number | null; sym: string; side: string; pnl: number | null; used: boolean; src: TwinCandidate | TwinRow }
const toItem = (r: TwinCandidate | TwinRow): Item | null => {
  const t = Date.parse(r.exit_at)
  if (!Number.isFinite(t)) return null
  const o = r.entry_at ? Date.parse(r.entry_at) : NaN
  return { id: r.external_id, t, open: Number.isFinite(o) && o < t && t - o <= MAX_POSITION_MS ? o : null, sym: r.symbol.toUpperCase(), side: r.side, pnl: r.pnl, used: false, src: r }
}

/** Откуда сделка — по виду номера: «o:…» → o, «bn:…» → bn; записана руками — null */
const sourceOf = (id: string | null) => (id ? id.split(':')[0] : null)
/** Номер — отпечаток строки файла, а не номер биржи */
const FILE_IDS = new Set(['f', 'h'])
const SPOT = 's'

/** Совпали вход и выход по времени, цены и размер — та же сделка, даже если PnL чуть другой */
function sameDeal(a: Item, b: Item): boolean {
  // крохи (isDust) — до 5 $ по цене продажи, по цене покупки могут стоить дороже; у крупных — до 0,2 % размера
  const near = (p: number | undefined, q: number | undefined, abs = 0) => p !== undefined && q !== undefined && Math.abs(Number(p) - Number(q)) <= Math.max(abs, Math.abs(Number(p)) * 0.003)
  const [p, q] = [a.src, b.src]
  return Math.abs(Date.parse(p.entry_at ?? '') - Date.parse(q.entry_at ?? '')) <= TWIN_WINDOW_MS && near(p.entry_price, q.entry_price) && near(p.exit_price, q.exit_price) && near(p.size_usd, q.size_usd, 10)
}
/** Спот по ключу и сделка другой природы (фьючерс по ключу) двойниками не бывают */
const spotApart = (x: string | null, y: string | null) => (x === SPOT || y === SPOT) && ![x, y].some((s) => s === null || FILE_IDS.has(s))

/** Могут ли эти две сделки быть одной и той же, пришедшей разными путями */
function canBeTwins(a: Item, b: Item): boolean {
  const [x, y] = [sourceOf(a.id), sourceOf(b.id)]
  if (spotApart(x, y)) return false
  if (x === null || x !== y) return true
  if (!FILE_IDS.has(x)) return false
  const same = (p: number | undefined, q: number | undefined) => p === undefined || q === undefined || Math.abs(Number(p) - Number(q)) <= Math.abs(Number(p)) * 0.001
  const [p, q] = [a.src, b.src]
  const [inA, inB] = [Date.parse(p.entry_at ?? ''), Date.parse(q.entry_at ?? '')]
  return !(Math.abs(inA - inB) > TWIN_WINDOW_MS) && same(p.entry_price, q.entry_price) && same(p.exit_price, q.exit_price) && same(p.size_usd, q.size_usd)
}

/**
 * Куски внутри целой сделки, последний — в момент её закрытия, сумма PnL = PnL целой.
 * Берём последние k кусков (частичные закрытия идут подряд перед полным): k = 2, 3, … пока сумма не сойдётся.
 */
function piecesOf(whole: Item, pool: Item[]): Item[] | null {
  if (whole.open === null || whole.pnl === null) return null
  const inside = pool
    .filter((p) => !p.used && !spotApart(sourceOf(p.id), sourceOf(whole.id)) && (sourceOf(p.id) !== sourceOf(whole.id) || FILE_IDS.has(sourceOf(p.id) ?? '')) && p.sym === whole.sym && p.side === whole.side && p.pnl !== null && p.t >= whole.open! - TWIN_WINDOW_MS && p.t <= whole.t + TWIN_WINDOW_MS)
    .sort((a, b) => a.t - b.t)
  if (inside.length < 2 || Math.abs(inside[inside.length - 1].t - whole.t) > TWIN_WINDOW_MS) return null
  let sum = 0
  for (let k = 1; k <= inside.length; k++) {
    sum += inside[inside.length - k].pnl!
    if (k >= 2 && close(whole.pnl, sum, 0.002)) return inside.slice(inside.length - k)
  }
  return null
}

/** external_id новых сделок, у которых уже есть записанный двойник (с другим номером или кусками) */
export function findTwins(trades: TwinCandidate[], existing: TwinRow[]): Set<string> {
  const out = new Set<string>()
  // Lighter: разные счета могут закрыть одинаковые позиции. Между API и CSV
  // сверяем цены и размер, т.к. в файле с исполнениями нет выплат фандинга.
  if (trades.length && trades.every((t) => /^lt(f)?:/.test(t.external_id))) {
    const used = new Set<TwinRow>()
    for (const t of trades) {
      const prefix = t.external_id.startsWith('lt:') ? 'ltf:' : 'lt:'
      const hit = existing.find((r) =>
        !used.has(r) && r.external_id?.startsWith(prefix) && r.symbol === t.symbol && r.side === t.side &&
        Math.abs(Date.parse(r.exit_at) - Date.parse(t.exit_at)) < 1000 &&
        Math.abs(Date.parse(r.entry_at ?? '') - Date.parse(t.entry_at ?? '')) < 1000 &&
        (['entry_price', 'exit_price', 'size_usd'] as const).every((k) =>
          Math.abs(Number(t[k]) - Number(r[k])) <= Math.max(1e-10, Math.abs(Number(t[k])) * 1e-6)))
      if (hit) {
        used.add(hit)
        out.add(t.external_id)
      }
    }
    return out
  }
  const ids = new Set(trades.map((t) => t.external_id))
  // тот же номер — это обычный дубль, его отсекает проверка по номеру; здесь такие записанные не трогаем
  const pool = existing.filter((r) => !r.external_id || !ids.has(r.external_id)).map(toItem).filter((x): x is Item => x !== null)
  const fresh = trades.map(toItem).filter((x): x is Item => x !== null)

  // 1. сделка в сделку
  for (const n of fresh) {
    const hit = pool.find((r) => !r.used && r.sym === n.sym && r.side === n.side && Math.abs(r.t - n.t) <= TWIN_WINDOW_MS && canBeTwins(n, r) && (close(r.pnl, n.pnl) || ([n, r].some((x) => sourceOf(x.id) === SPOT) && sameDeal(n, r))))
    if (hit) {
      hit.used = true
      n.used = true
      out.add(n.id!)
    }
  }
  // 2а. новые куски → записанная целая
  for (const whole of pool) {
    if (whole.used) continue
    const pieces = piecesOf(whole, fresh)
    if (!pieces) continue
    whole.used = true
    for (const p of pieces) {
      p.used = true
      out.add(p.id!)
    }
  }
  // 2б. новая целая → записанные куски
  for (const whole of fresh) {
    if (whole.used) continue
    const pieces = piecesOf(whole, pool)
    if (!pieces) continue
    for (const p of pieces) p.used = true
    whole.used = true
    out.add(whole.id!)
  }
  return out
}

/** Окно времени, в котором искать двойников у этих сделок (от самого раннего открытия; null — сделок нет) */
export function twinRange(trades: TwinCandidate[]): { from: string; to: string } | null {
  const ts = trades.map((t) => Date.parse(t.exit_at)).filter(Number.isFinite)
  if (!ts.length) return null
  const opens = trades.map((t) => (t.entry_at ? Date.parse(t.entry_at) : NaN)).filter((x) => Number.isFinite(x))
  // куски целой сделки закрываются после её открытия; целая из файла открыта раньше своих кусков — берём с запасом на позицию
  const from = Math.min(...ts, ...opens.filter((o) => Math.min(...ts) - o <= MAX_POSITION_MS)) - TWIN_WINDOW_MS
  return { from: new Date(from).toISOString(), to: new Date(Math.max(...ts) + MAX_POSITION_MS + TWIN_WINDOW_MS).toISOString() }
}
