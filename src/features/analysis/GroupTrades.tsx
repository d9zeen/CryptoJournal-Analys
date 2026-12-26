/**
 * «Разбор» → лента сделок на всю ширину над таблицей: карточки со скриншотом графика, пара, PnL, Long / Short, дата.
 * Листается слева направо (свайп, тачпад, Shift + колесо, кнопки ‹ ›), карточки встают по краю (scroll-snap).
 * Карточка — ссылка на сделку. Выбрана строка таблицы — только её сделки, иначе все сделки периода.
 * Рисуется порциями по CHUNK карточек: подошли к концу ленты — дорисовываем следующую (аудит 04.12.2026: 5000 карточек сразу — 100 тыс. элементов, клик 11 с).
 * Ни у одной сделки нет скриншота — карточки без места под картинку (иначе ряд «Нет скриншота» уводит таблицу ниже экрана).
 * Образцы (правило 8): 21st.dev/@prebuiltui/components/image-gallery, 21st.dev/@ruixen.ui/components/card-stack.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { fmt, useT } from '@/i18n'
import { Card } from '@/components/ui/Card'
import { SideBadge } from '@/components/SideBadge'
import { formatDateShort, formatPnl, tradePnlClass } from '@/lib/format'
import { prefersReducedMotion } from '@/lib/motion'
import { screenshotUrls } from '@/features/trades/screenshot'
import type { TradeWithTags } from '@/types/db'
import { tradeDate } from '@/lib/tradeDate'
import { CoinChip } from '@/features/portfolio/CoinChip'

type Props = {
  /** заголовок: название выбранной строки или null — «Все сделки периода» */
  name: string | null
  trades: TradeWithTags[]
  onReset: () => void
  /** подсказка «нажми на строку» — только когда под лентой есть таблица */
  canPick?: boolean
  /** открыть сделку на месте (живой пример на главной); нет — карточка ведёт на страницу сделки */
  onOpen?: (id: string) => void
}

/** первый скриншот сделки (по порядку) */
const firstShot = (tr: TradeWithTags) => [...(tr.trade_screenshots ?? [])].sort((a, b) => a.sort_order - b.sort_order)[0]?.path ?? null

/** сколько карточек дорисовывать за раз */
export const CHUNK = 24

export function GroupTrades({ name, trades, onReset, canPick = true, onOpen }: Props) {
  const t = useT()
  const a = t.analysis.trades
  const [order, setOrder] = useState<'new' | 'loss'>('new')
  const strip = useRef<HTMLUListElement>(null)
  const [edge, setEdge] = useState({ start: true, end: true })
  const [limit, setLimit] = useState(CHUNK)

  const sorted = useMemo(
    () =>
      [...trades].sort((x, y) =>
        order === 'loss' ? Number(x.pnl ?? 0) - Number(y.pnl ?? 0) : tradeDate(y).localeCompare(tradeDate(x)),
      ),
    [trades, order],
  )
  const visible = useMemo(() => sorted.slice(0, limit), [sorted, limit])
  const more = sorted.length > visible.length
  const withShots = useMemo(() => trades.some((tr) => (tr.trade_screenshots?.length ?? 0) > 0), [trades])
  const paths = useMemo(() => visible.map(firstShot).filter((p): p is string => p !== null), [visible])

  // временные ссылки на картинки — только для нарисованных карточек (картинки грузятся по мере прокрутки: loading="lazy")
  const { data: urls } = useQuery({
    queryKey: ['screenshotUrls', paths],
    enabled: paths.length > 0,
    staleTime: 50 * 60_000,
    placeholderData: (prev) => prev,
    queryFn: () => screenshotUrls(paths),
  })

  // кнопки ‹ › гаснут у краёв ленты
  useEffect(() => {
    const el = strip.current
    if (!el) return
    const update = () => {
      const left = el.scrollWidth - el.scrollLeft - el.clientWidth
      // до конца нарисованного — меньше экрана: дорисовываем следующую порцию
      if (more && left < el.clientWidth) setLimit((l) => l + CHUNK)
      setEdge({ start: el.scrollLeft <= 2, end: !more && left <= 2 })
    }
    update()
    el.addEventListener('scroll', update, { passive: true })
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => {
      el.removeEventListener('scroll', update)
      ro.disconnect()
    }
  }, [visible.length, more])
  // на начало ленты при смене порядка
  // фигурные скобки обязательны: в новых браузерах scrollTo возвращает Promise, а React принял бы его за функцию очистки
  useEffect(() => {
    strip.current?.scrollTo({ left: 0 })
  }, [order])

  const page = (dir: 1 | -1) => {
    const el = strip.current
    if (el) el.scrollBy({ left: dir * el.clientWidth * 0.9, behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
  }
  const arrow = 'place-items-center size-8 rounded-lg border border-border bg-surface text-muted transition-colors hover:text-text disabled:opacity-40 disabled:hover:text-muted'

  return (
    <Card data-shot="group-trades" className="flex min-w-0 flex-col gap-3 !p-4 sm:!p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="truncate font-semibold">{name ? fmt(a.of, { name, trades: fmt(t.dashboard.tooltipTrades, { n: trades.length }) }) : a.all}</h2>
          <p className="text-xs text-muted">
            {name ? (
              <button type="button" onClick={onReset} className="text-primary hover:underline">
                {a.reset}
              </button>
            ) : canPick ? (
              a.pickHint
            ) : null}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div role="group" aria-label={a.label} className="inline-flex rounded-lg border border-border bg-surface p-0.5 text-xs">
            {(['new', 'loss'] as const).map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={order === k}
                onClick={() => {
                  setOrder(k)
                  setLimit(CHUNK)
                }}
                className={`rounded-md px-2.5 py-1 transition-colors pointer-coarse:py-2 ${order === k ? 'bg-surface-2 text-text' : 'text-muted hover:text-text'}`}
              >
                {k === 'new' ? a.sortNew : a.sortLoss}
              </button>
            ))}
          </div>
          <button type="button" aria-label={a.prev} disabled={edge.start} onClick={() => page(-1)} className={`${arrow} hidden sm:grid`}>
            ‹
          </button>
          <button type="button" aria-label={a.next} disabled={edge.end} onClick={() => page(1)} className={`${arrow} hidden sm:grid`}>
            ›
          </button>
        </div>
      </div>

      {/* лента: листается вбок, карточки встают по левому краю */}
      <ul
        ref={strip}
        data-strip
        data-shown={visible.length}
        aria-label={a.label}
        className="-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto overflow-y-hidden px-4 pb-2 sm:-mx-5 sm:scroll-px-5 sm:px-5"
      >
        {visible.map((tr) => {
          const path = firstShot(tr)
          const url = path ? urls?.get(path) : undefined
          const count = tr.trade_screenshots?.length ?? 0
          const pnl = tr.pnl === null ? null : Number(tr.pnl)
          return (
            <li key={tr.id} className="w-[78%] shrink-0 snap-start sm:w-[320px] xl:w-[360px]">
              <CardLink id={tr.id} onOpen={onOpen}>
                {withShots && (
                  // на компьютере картинка ниже (160 px, обрезается по краям): ряд со скриншотами не уводит таблицу под экран на 1440 × 900 (аудит 04.12.2026)
                  <div className="relative aspect-[16/10] overflow-hidden rounded-lg bg-surface-2 lg:aspect-auto lg:h-40">
                    {url ? (
                      <img src={url} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" />
                    ) : (
                      <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 text-xs text-muted">
                        <svg viewBox="0 0 24 24" className="size-5 opacity-60" fill="none" stroke="currentColor" strokeWidth={1.6} aria-hidden>
                          <path d="M3 17l5-6 4 4 3-3 6 5M4 5h16v14H4z" strokeLinejoin="round" />
                        </svg>
                        {path ? '' : a.noShot}
                      </div>
                    )}
                    {count > 1 && <span className="absolute right-1.5 bottom-1.5 rounded-md bg-bg/80 px-1.5 py-0.5 text-xs">{fmt(a.shots, { n: count })}</span>}
                  </div>
                )}
                {/* строка 1: пара и PnL; строка 2: Long / Short и дата */}
                <div className="flex items-baseline justify-between gap-1.5 px-1 text-sm">
                  <span className="min-w-0 truncate font-medium" title={tr.title ?? tr.symbol}>
                    {/* вопрос Polymarket — одной строкой с «…» (плашка пишет его в две и обрезалась на полуслове) */}
                    {tr.title ?? <CoinChip symbol={tr.symbol} />}
                  </span>
                  <span className={`num shrink-0 font-semibold ${tradePnlClass(tr)}`}>{formatPnl(pnl)}</span>
                </div>
                <div className="flex items-center justify-between gap-1.5 px-1 pb-0.5 text-xs text-muted">
                  <SideBadge side={tr.side} />
                  <span>{formatDateShort(tradeDate(tr))}</span>
                </div>
              </CardLink>
            </li>
          )
        })}
      </ul>
    </Card>
  )
}

function CardLink({ id, onOpen, children }: { id: string; onOpen: Props['onOpen']; children: ReactNode }) {
  const cls =
    'group flex h-full flex-col gap-1.5 rounded-xl border border-border bg-surface-2/40 p-1.5 transition-colors hover:border-primary/60 focus-visible:outline-2 focus-visible:outline-primary'
  return onOpen ? (
    <button type="button" data-trade-card onClick={() => onOpen(id)} className={`${cls} w-full text-left`}>
      {children}
    </button>
  ) : (
    <Link to={`/trades/${id}`} data-trade-card className={cls}>
      {children}
    </Link>
  )
}
