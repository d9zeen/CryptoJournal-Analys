/**
 * «Подключённые биржи» на странице «Биржи».
 *  - слева — «Мозг из сделок» (владелец 26.11.2026, components/fx/TradeBrain3D; до этого — «Спираль времени»): сделки за выбранный диапазон (неделя … всё время) —
 *    камни на нити времени; навёл — сделка, нажал — её страница; «Обновить» в углу сцены — все работающие подключения разом.
 *    Пока грузятся сделки и сцена — тихая заготовка (BrainPlaceholder); плоская «Орбита» — только если WebGL нет;
 *    Нажал на подпись монеты в сцене — мозг поворачивается к её доле, справа карточка монеты (сделки, винрейт, результат) и «Весь мозг».
 *  - демо-счёт (гость, подключений нет; владелец 01.12.2026): тот же мозг из демо-сделок, справа — «Мозг из сделок демо-счёта» и биржи из сделок, без статуса ключа.
 *  - подключений нет (владелец 03.12.2026: «мозг у всех»): есть сделки (файлом / вручную) — мозг из них («Мозг из ваших сделок»);
 *    сделок нет — пример на выдуманных сделках (diaryTrades, как на главной) с пометкой в сцене, нейрон не открывается; кнопка — «Подключить биржу» (на Basic — строка про тариф).
 *  - справа — «Подключено: Bybit, OKX…», как приходят сделки, итог за 30 дней, список подключённых бирж (точка статуса; наведение — горят
 *    только сделки этой биржи и виден статус, нажатие — панель биржи) и «Подключить ещё».
 * Проблемы с ключом — строками под блоком (ConnectionsCard).
 */
import { Suspense, useCallback, useMemo, useState, type ReactNode } from 'react'
import { lazyPart } from '@/components/lazyPart'
import { useNavigate } from 'react-router'
import { fmt, useT } from '@/i18n'
import { exchangeName } from '@/lib/exchanges'
import { baseCoin, coinKey } from '@/lib/coin'
import { formatDayShort, formatDuration, formatPercent, formatPnl, formatTimeIn } from '@/lib/format'
import { useMediaQuery } from '@/lib/useMediaQuery'
import { radioKeys } from '@/lib/radioKeys'
import { browserTimeZone, zonedParts } from '@/lib/tz'
import { Button } from '@/components/ui/Button'
import { ExchangeLogo } from '@/components/ExchangeLogo'
import { AnimatedNumber } from '@/components/AnimatedNumber'
import { Orbit } from '@/components/fx/Orbit'
import { BrainPlaceholder } from '@/components/fx/BrainPlaceholder'
import { Skeleton } from '@/components/Skeleton'
import type { BrainTrade } from '@/components/fx/TradeBrain3D'
import { useTrades } from '@/features/trades/api'
import { useProfile } from '@/features/settings/api'
import { outcomeOf } from '@/lib/calc/stats'
import { coinIconUrl } from '@/lib/coinIconUrl'
import { useCoinLooks } from '@/features/portfolio/coinIcons'
import { diaryTrades } from '@/features/landing/diary/data'
import { errorCodeOf, type Connection } from './api'

/** все сделки за всё время — для порядка монет (доли в мозге стоят на своих местах при любом диапазоне) */
const ALL_TIME = { from: null, to: null }
const TradeBrain3D = lazyPart(() => import('@/components/fx/TradeBrain3D').then((m) => ({ default: m.TradeBrain3D })))

/** сколько последних сделок на спирали (больше — мелко и тяжело); остальные — в итоге справа */
const MAX_NODES = 5000

/** диапазон спирали (владелец 25.11.2026: «выбирать диапазон — неделя, месяц и т. д.»): дней назад от сейчас, 0 — всё время */
const RANGES = [7, 30, 90, 365, 0] as const
type RangeDays = (typeof RANGES)[number]

type Props = {
  conns: Connection[]
  pro: boolean
  onAdd: () => void
  /** нажали на биржу в списке — панель этой биржи */
  onOpen: (exchange: string) => void
  /** «Обновить» в сцене — все работающие подключения */
  onRefresh: () => void
  refreshing: boolean
  /**
   * live — есть подключения; demo — гость демо-счёта (мозг из демо-сделок);
   * none — подключений нет: мозг из своих сделок (файлом / вручную), а если их нет — пример на выдуманных сделках
   */
  mode?: 'live' | 'demo' | 'none'
  /** кнопка внизу вместо «Подключить ещё» (none: «Подключить биржу» или строка про тариф) */
  cta?: ReactNode
}

/**
 * Доля монеты в «Мозге»: BTCUSDT → BTC, ETH-USDT-SWAP → ETH, 1000PEPE / kPEPE → PEPE (одна доля с PEPE — baseCoin, как в плашках монет;
 * аудит 04.12.2026: 1000PEPE была отдельной долей, и её плашка наезжала на соседние); Polymarket — начало вопроса
 */
function shortLabel(symbol: string, title?: string | null): string {
  if (title) return title.length > 16 ? title.slice(0, 15) + '…' : title
  return baseCoin(symbol) || symbol
}


const FRAME =
  'grid items-center justify-items-center gap-4 rounded-xl border border-border bg-surface px-4 py-4 sm:px-8 lg:grid-cols-[auto_minmax(0,24rem)] lg:justify-center lg:justify-items-start lg:gap-8 xl:gap-12 xl:py-6'

/** Сцена «Мозга» на широком экране чуть левее: слева от неё много воздуха, а мозг прижимался к тексту (владелец 24.12.2026: «подвинуть чуть-чуть левее») */
const SCENE_SHIFT = 'xl:-translate-x-12 2xl:-translate-x-24'

/** Высота сцены «Мозга» (ширина — ×1,3); на телефоне — по ширине экрана */
function useBrainSize() {
  const huge = useMediaQuery('(min-width: 1536px)')
  const wide = useMediaQuery('(min-width: 1280px)')
  const mid = useMediaQuery('(min-width: 768px)')
  const phoneW = typeof window === 'undefined' ? 390 : window.innerWidth
  return { size: huge ? 540 : wide ? 460 : mid ? 380 : Math.min(320, Math.floor((phoneW - 80) / 1.3)), wide, mid }
}

/** Пока грузится список подключений — рамка тех же размеров: иначе сетка бирж прыгает вниз на полэкрана прямо под мышью (аудит 23.12.2026) */
export function LinkedOrbitPlaceholder() {
  const t = useT()
  const { size } = useBrainSize()
  return (
    <div className={FRAME} aria-busy>
      <span className="sr-only">{t.common.loading}</span>
      <BrainPlaceholder size={size} className={SCENE_SHIFT} />
      <div aria-hidden className="min-h-[26rem] w-full max-w-xl lg:min-h-0 lg:max-w-none" />
    </div>
  )
}

export function LinkedOrbit({ conns, pro, onAdd, onOpen, onRefresh, refreshing, mode = 'live', cta }: Props) {
  const t = useT()
  const c = t.connections
  const navigate = useNavigate()
  const [noGl, setNoGl] = useState(false)
  const [focus, setFocus] = useState<string | null>(null)

  // сделки за выбранный диапазон (по закрытию), в поясе пользователя
  const { data: profile } = useProfile()
  const tz = profile?.timezone || browserTimeZone()
  const [days, setDays] = useState<RangeDays>(0) // владелец 26.11.2026: «все сделки за всё время»
  const range = useMemo(() => ({ from: days ? new Date(Date.now() - days * 86_400_000).toISOString() : null, to: null }), [days])
  const rangeName = (d: RangeDays) => (d === 7 ? c.planet.ranges.week : d === 30 ? c.planet.ranges.month : d === 90 ? c.planet.ranges.quarter : d === 365 ? c.planet.ranges.year : c.planet.ranges.all)
  const { data: realTrades } = useTrades(range)
  const { data: realAll } = useTrades(ALL_TIME)
  // подключений и сделок нет — пример на выдуманных сделках (те же 60, что на главной); диапазон — по закрытию
  const sampleAll = useMemo(() => (mode === 'none' && realAll?.length === 0 ? diaryTrades() : null), [mode, realAll])
  const kind = mode === 'live' ? 'live' : mode === 'demo' ? 'demo' : sampleAll ? 'sample' : 'own'
  const pending = mode === 'none' && realAll === undefined
  const allTrades = sampleAll ?? realAll
  const trades = useMemo(
    () => (sampleAll ? sampleAll.filter((tr) => !range.from || (tr.exit_at !== null && tr.exit_at >= range.from)) : realTrades),
    [sampleAll, realTrades, range.from],
  )
  const loading = trades === undefined
  // одна биржа двумя ключами — одна; в порядке подключения; без подключений (демо, свои сделки, пример) — биржи из самих сделок
  const ids = useMemo(
    () => (kind !== 'live' ? [...new Set((allTrades ?? []).map((tr) => tr.exchange))] : [...new Set(conns.map((cn) => cn.exchange))]),
    [kind, allTrades, conns],
  )
  const lit = useMemo(() => new Set(ids), [ids])
  const names = ids.slice(0, 3).map((ex) => exchangeName(ex, ex)).join(', ') + (ids.length > 3 ? ` ${fmt(c.linked.more, { n: ids.length - 3 })}` : '')
  // порядок монет — по первой закрытой сделке за всё время
  const coinOrder = useMemo(() => {
    const seen = new Set<string>()
    const rows = (allTrades ?? []).filter((tr) => tr.exit_at && tr.pnl !== null).sort((a, b) => Date.parse(a.exit_at!) - Date.parse(b.exit_at!))
    for (const tr of rows) seen.add(shortLabel(tr.symbol, tr.title))
    return [...seen]
  }, [allTrades])
  const [coin, setCoin] = useState<string | null>(null)
  const today = zonedParts(new Date().toISOString(), tz).date
  const yesterday = zonedParts(new Date(Date.now() - 86_400_000).toISOString(), tz).date
  const dayLabel = useCallback((day: string) => (day === today ? c.planet.today : day === yesterday ? c.planet.yesterday : formatDayShort(day)), [today, yesterday, c])

  const closed = useMemo(
    () => (trades ?? []).filter((tr) => tr.exit_at && tr.pnl !== null).sort((a, b) => Date.parse(a.exit_at!) - Date.parse(b.exit_at!)),
    [trades],
  )
  const total = useMemo(() => closed.reduce((s, tr) => s + Number(tr.pnl), 0), [closed])
  const counts = useMemo(() => closed.reduce<Record<string, number>>((m, tr) => ((m[tr.exchange] = (m[tr.exchange] ?? 0) + 1), m), {}), [closed])
  // иконки и цвета монет — те же, что в «Портфеле» (у тикера — монета с большей капитализацией), только монеты из сделок (coinIcons.ts)
  const coinKeys = useMemo(() => [...new Set(closed.filter((tr) => tr.market_type !== 'prediction').map((tr) => coinKey(tr.symbol)))].sort(), [closed])
  const look = useCoinLooks(coinKeys)
  const lookSig = coinKeys.map((k) => look(k)?.icon ?? '').join('|')
  const icons = useMemo(() => {
    const m = new Map<string, { icon: string | null; color: string | null }>()
    for (const k of coinKeys) {
      const l = look(k)
      if (l) m.set(k, l)
    }
    return m
    // lookSig — логотипы пришли
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coinKeys, lookSig])
  const spiral = useMemo<BrainTrade[]>(
    () =>
      closed.slice(-MAX_NODES).map((tr) => {
        const day = zonedParts(tr.exit_at!, tz).date
        const label = shortLabel(tr.symbol, tr.title)
        return {
          id: tr.id,
          exchange: tr.exchange,
          exName: exchangeName(tr.exchange, t.exchange.other),
          label,
          icon: tr.market_type === 'prediction' ? null : coinIconUrl(icons.get(coinKey(tr.symbol))?.icon ?? null),
          color: tr.market_type === 'prediction' ? null : (icons.get(coinKey(tr.symbol))?.color ?? null),
          symbol: tr.title || tr.symbol,
          side: tr.side === 'short' ? t.side.short : t.side.long,
          pnl: Number(tr.pnl),
          even: tr.even,
          when: `${dayLabel(day)}, ${formatTimeIn(tr.exit_at!, tz)}`,
        }
      }),
    [closed, tz, t, dayLabel, icons],
  )

  // выбранная монета: итог по ней в выбранном диапазоне; в диапазоне её нет — снова весь мозг
  const coinStats = useMemo(() => {
    if (!coin) return null
    const mine = spiral.filter((tr) => tr.label === coin)
    if (!mine.length) return null
    const pnl = mine.reduce((s, tr) => s + tr.pnl, 0)
    return { n: mine.length, pnl, win: mine.filter((tr) => outcomeOf(tr) === 'win').length / mine.length, icon: mine.find((tr) => tr.icon)?.icon ?? null }
  }, [coin, spiral])
  const activeCoin = coinStats ? coin : null

  // список подключённых бирж: точка статуса и строка «обновлено 12 мин назад» / «ключ не работает»
  const rows = useMemo(() => {
    const now = Date.now()
    return ids.map((ex) => {
      const mine = conns.filter((cn) => cn.exchange === ex)
      const codes = mine.flatMap((cn) => errorCodeOf(cn.last_error) ?? [])
      const error = codes.length > 0
      const last = Math.max(0, ...mine.map((cn) => (cn.last_sync_at ? Date.parse(cn.last_sync_at) : 0)))
      const ago = last ? now - last : null
      const when = ago === null ? c.neverSynced : ago < 60_000 ? c.updatedNow : fmt(c.updatedAgo, { ago: formatDuration(ago) })
      const name = ex === 'evm' ? 'EVM' : ex === 'solana' ? 'Solana' : exchangeName(ex, ex)
      if (kind === 'demo') return { ex, name, error: false, status: c.linked.demoStatus }
      if (kind === 'own') return { ex, name, error: false, status: c.linked.ownStatus }
      if (kind === 'sample') return { ex, name, error: false, status: c.linked.sampleStatus }
      return { ex, name, error, status: error ? (codes.some((x) => x.startsWith('KEY_')) ? c.planet.error : c.planet.attention) : `${c.status.ok} · ${when.charAt(0).toLowerCase()}${when.slice(1)}` }
    })
  }, [ids, conns, c, kind])

  const { size, wide, mid } = useBrainSize()
  const flat = <Orbit size={wide ? 380 : mid ? 320 : 250} lit={lit} />
  // в примере сделок в базе нет — нейрон только показывает карточку
  const openTrade = useCallback((id: string) => (kind === 'sample' ? undefined : navigate(`/trades/${id}`)), [navigate, kind])
  const title = kind === 'demo' ? c.linked.demoTitle : kind === 'own' ? c.linked.ownTitle : kind === 'sample' ? c.linked.sampleTitle : fmt(c.linked.title, { names })
  const text = kind === 'demo' ? c.linked.demoText : kind === 'own' ? c.linked.ownText : kind === 'sample' ? c.linked.sampleText : pro ? c.linked.textPro : c.linked.textFree
  const listTitle = kind === 'demo' ? c.linked.demoList : kind === 'own' ? c.linked.ownList : kind === 'sample' ? c.linked.sampleList : c.planet.list
  const hint = kind === 'sample' ? (mid ? c.linked.sampleHint : c.linked.sampleHintTouch) : mid ? c.planet.hint : c.planet.hintTouch

  return (
    <div
      data-linked-orbit
      data-brain-mode={pending ? 'pending' : kind}
      className={FRAME}
    >
      <div className={`relative grid place-items-center ${SCENE_SHIFT}`} style={{ width: Math.round(size * 1.3), height: size, maxWidth: '100%' }}>
        {kind === 'sample' && (
          <span data-brain-sample className="pointer-events-none absolute bottom-2 right-2 z-10 rounded-full border border-border bg-surface/90 px-2.5 py-1 text-xs font-semibold text-muted">
            {c.linked.sampleBadge}
          </span>
        )}
        {noGl ? (
          flat
        ) : trades === undefined || pending ? (
          <BrainPlaceholder size={size} />
        ) : (
          <Suspense fallback={<BrainPlaceholder size={size} />}>
            <TradeBrain3D
              trades={spiral}
              size={size}
              focus={focus}
              busy={refreshing}
              onOpenTrade={openTrade}
              onRefresh={kind === 'live' ? onRefresh : undefined}
              labels={{ scene: fmt(c.planet.scene, { range: rangeName(days).toLowerCase() }), refresh: c.planet.refresh, empty: c.planet.empty, enter: c.planet.enter, exit: c.planet.exit, wheel: c.planet.wheel }}
              onFail={() => setNoGl(true)}
              coins={coinOrder}
              coin={activeCoin}
              onCoin={setCoin}
            />
          </Suspense>
        )}
      </div>
      <div className="flex w-full max-w-xl flex-col gap-4 lg:max-w-none">
        <div className="flex flex-col gap-2 text-center lg:text-left">
          {pending ? (
            <>
              <Skeleton className="mx-auto h-7 w-64 rounded-md lg:mx-0" />
              <Skeleton className="mx-auto h-10 w-full max-w-sm rounded-md lg:mx-0" />
            </>
          ) : (
            <>
              <p className="font-display text-xl font-semibold xl:text-2xl">{title}</p>
              <p className="text-sm text-muted">{text}</p>
            </>
          )}
        </div>
        {/* итог за 30 дней — числа догоняют, когда приходят новые сделки */}
        {/* диапазон спирали и итога */}
        <div role="radiogroup" aria-label={c.planet.range} onKeyDown={radioKeys} data-brain-range className="flex flex-wrap justify-center gap-1.5 lg:justify-start">
          {RANGES.map((d) => (
            <button
              key={d}
              type="button"
              role="radio"
              aria-checked={days === d}
              tabIndex={days === d ? 0 : -1}
              data-range={d}
              onClick={() => setDays(d)}
              className={`h-8 rounded-full border px-3 text-xs font-semibold transition-colors ${days === d ? 'border-primary bg-primary/12 text-text' : 'border-border text-muted hover:border-primary/60 hover:text-text'}`}
            >
              {rangeName(d)}
            </button>
          ))}
        </div>
        <div data-brain-stats className="flex justify-center gap-8 lg:justify-start">
          <div>
            <p className="text-xs text-muted">{c.planet.trades}</p>
            {loading ? <Skeleton className="mt-1 h-8 w-12 rounded-md xl:h-9" /> : <AnimatedNumber value={closed.length} format={(n) => String(Math.round(n))} className="num font-display text-2xl font-semibold xl:text-3xl" />}
          </div>
          <div>
            <p className="text-xs text-muted">{c.planet.result}</p>
            {loading ? (
              <Skeleton className="mt-1 h-8 w-28 rounded-md xl:h-9" />
            ) : (
              <AnimatedNumber
                value={total}
                format={formatPnl}
                className={`num font-display text-2xl font-semibold xl:text-3xl ${total > 0 ? 'text-up' : total < 0 ? 'text-down' : ''}`}
              />
            )}
          </div>
        </div>
        {closed.length > MAX_NODES && (
          <p data-brain-trimmed className="-mt-2 text-center text-xs text-muted lg:text-left">{fmt(c.planet.trimmed, { n: MAX_NODES, total: closed.length })}</p>
        )}
        {activeCoin && coinStats && (
          <div data-brain-coin-card={activeCoin} className="flex items-center gap-3 rounded-lg border border-primary/60 bg-primary/8 px-3 py-2.5 animate-rise">
            {coinStats.icon ? <img src={coinStats.icon} alt="" className="size-7 shrink-0 rounded-full bg-surface-2" /> : null}
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">{activeCoin}</p>
              <p className="text-xs text-muted">{fmt(c.planet.coinLine, { n: coinStats.n, win: formatPercent(coinStats.win, 0) })}</p>
            </div>
            <span className={`num shrink-0 text-sm font-semibold ${coinStats.pnl > 0 ? 'text-up' : coinStats.pnl < 0 ? 'text-down' : ''}`}>{formatPnl(coinStats.pnl)}</span>
            <button
              type="button"
              data-brain-coin-reset
              onClick={() => setCoin(null)}
              className="h-8 shrink-0 rounded-lg border border-border bg-surface px-2.5 text-xs font-semibold transition-colors hover:border-primary"
            >
              {c.planet.allBrain}
            </button>
          </div>
        )}
        <div className="border-t border-border pt-3">
          <p className="mb-1 text-xs text-muted">{listTitle}</p>
          <ul onPointerLeave={() => setFocus(null)}>
            {rows.map((r) => (
              <li key={r.ex}>
                <button
                  type="button"
                  data-brain-ex={r.ex}
                  data-status={r.error ? 'error' : 'ok'}
                  onPointerEnter={() => setFocus(r.ex)}
                  onFocus={() => setFocus(r.ex)}
                  onBlur={() => setFocus(null)}
                  onClick={() => onOpen(r.ex)}
                  className="group -mx-2 grid w-[calc(100%+1rem)] grid-cols-[1.5rem_auto_1fr] items-center gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-surface-2 focus-visible:bg-surface-2"
                >
                  <span className="relative size-6">
                    <ExchangeLogo id={r.ex} className="size-6 rounded-md" />
                    {kind === 'live' && <span aria-hidden className={`absolute -right-1 -top-1 size-2.5 rounded-full border-2 border-surface ${r.error ? 'bg-down' : 'bg-up'}`} />}
                  </span>
                  <span className="text-sm font-semibold">{r.name}</span>
                  <span className="truncate text-right text-xs text-muted">
                    {loading ? (
                      <Skeleton className="ml-auto inline-block h-3 w-6 rounded group-hover:hidden group-focus-visible:hidden" />
                    ) : (
                      <span className="num group-hover:hidden group-focus-visible:hidden">{counts[r.ex] ?? '—'}</span>
                    )}
                    <span className="hidden group-hover:inline group-focus-visible:inline">{r.status}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
        {kind === 'live' && (
        <ul data-planet-legend className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs text-muted lg:justify-start">
          <li className="flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-up" aria-hidden />
            {c.planet.legendOk}
          </li>
          <li className="flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-down" aria-hidden />
            {c.planet.legendError}
          </li>
        </ul>
        )}
        <p data-planet-hint className="text-center text-xs text-muted lg:text-left">{hint}</p>
        {cta ?? (
          <Button variant="secondary" className="self-center lg:self-start" onClick={onAdd}>
            {kind === 'demo' ? c.linked.demoCta : c.linked.cta}
          </Button>
        )}
      </div>
    </div>
  )
}
