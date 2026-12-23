/**
 * Печать месяца (владелец 23.12.2026: «один лист А4 — для себя или для наставника»): кнопка «PDF» в окне «Итоги месяца».
 * Через печать браузера, без библиотек: лист рисуется в <body> рядом с приложением (на экране — за краем, чтобы померить),
 * при печати видно только его (@media print в theme.css). Всегда белый — свои токены у .print-sheet, какая бы тема ни была на сайте.
 * На листе: итог и сравнение, показатели, кривая по дням (SVG — в PDF остаётся векторной), календарь месяца,
 * «Что сработало» / «Во что обошлось», вывод и сделки месяца — сколько влезает до низа листа, остальное — «и ещё N».
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { fmt, useT } from '@/i18n'
import { dtf, formatDateShort, formatPnl, formatPnlShort, formatR, pnlClass } from '@/lib/format'
import { intlLocale } from '@/lib/locale'
import { baseCoin, quoteCoin } from '@/lib/coin'
import { monotonePath } from '@/lib/calc/monthCurve'
import type { MonthRecap, RecapDay, RecapTrade } from '@/lib/calc/recap'

export type SheetRow = [label: string, value: ReactNode]

type Props = {
  title: string
  year: string
  recap: MonthRecap
  days: RecapDay[]
  trades: RecapTrade[]
  kpis: { label: string; value: string }[]
  prevLabel: string
  good: SheetRow[]
  bad: SheetRow[]
  insight: string | null
  timeZone: string
  /** печать закончилась (или отменена) — лист убрать */
  onDone: () => void
}

const W = 1000
const H = 230
const PAD = 14

/** Кривая по дням: 0 до первого дня, дальше итог на конец каждого дня — плавно, без углов */
function Curve({ days }: { days: RecapDay[] }) {
  const g = useMemo(() => {
    const vals = [0, ...days.map((d) => d.cum)]
    const lo = Math.min(0, ...vals)
    const hi = Math.max(0, ...vals)
    const span = hi - lo || 1
    const y = (v: number) => PAD + (1 - (v - lo) / span) * (H - PAD * 2)
    const x = (i: number) => (i / days.length) * W
    const pts = vals.map((v, i) => ({ x: x(i), y: y(v) }))
    return { line: monotonePath(pts), zero: y(0), pts }
  }, [days])
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="block h-[36mm] w-full overflow-visible" aria-hidden>
      <defs>
        <linearGradient id="sheet-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--color-primary)" stopOpacity="0.16" />
          <stop offset="1" stopColor="var(--color-primary)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <line x1="0" x2={W} y1={g.zero} y2={g.zero} stroke="var(--color-border)" strokeWidth="1.5" strokeDasharray="6 6" vectorEffect="non-scaling-stroke" />
      <path d={`${g.line} L${W} ${H} L0 ${H}Z`} fill="url(#sheet-fill)" />
      <path d={g.line} fill="none" stroke="var(--color-primary)" strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

/** Календарь месяца: неделя с понедельника, в днях со сделками — короткая сумма на мягкой заливке плюса / минуса */
function MonthGrid({ days }: { days: RecapDay[] }) {
  const lead = (new Date(`${days[0].date}T12:00:00Z`).getUTCDay() + 6) % 7
  const wd = dtf(intlLocale(), { weekday: 'short', timeZone: 'UTC' })
  // 7 дней с понедельника 5 января 2026
  const names = Array.from({ length: 7 }, (_, i) => wd.format(new Date(Date.UTC(2026, 0, 5 + i, 12))))
  return (
    <div className="grid grid-cols-7 gap-[1mm]">
      {names.map((n) => (
        <div key={n} className="pb-[0.6mm] text-center text-[0.68rem] text-muted">
          {n}
        </div>
      ))}
      {Array.from({ length: lead }, (_, i) => (
        <div key={`e${i}`} />
      ))}
      {days.map((d) => (
        <div
          key={d.date}
          data-sheet-day={d.count ? (d.pnl > 0 ? 'up' : d.pnl < 0 ? 'down' : 'even') : undefined}
          className={`flex h-[10mm] min-w-0 flex-col justify-between rounded-[1.2mm] border px-[1mm] py-[0.8mm] ${
            d.count ? (d.pnl > 0 ? 'border-up/40 bg-up/10' : d.pnl < 0 ? 'border-down/40 bg-down/10' : 'border-border') : 'border-border/60'
          }`}
        >
          {/* подписи календаря — как подписи осей графика: мельче 12px можно */}
          <span className="text-[0.64rem] leading-none text-muted">{Number(d.date.slice(8))}</span>
          {d.count > 0 && <span className={`num text-right text-[0.64rem] leading-none font-semibold tracking-tight whitespace-nowrap ${pnlClass(d.pnl)}`}>{formatPnlShort(d.pnl)}</span>}
        </div>
      ))}
    </div>
  )
}

function Rows({ title, tone, rows }: { title: string; tone: string; rows: SheetRow[] }) {
  if (!rows.length) return null
  return (
    <section>
      <h3 className={`mb-[1mm] text-[0.75rem] font-bold tracking-wide uppercase ${tone}`}>{title}</h3>
      {rows.map(([label, value]) => (
        <div key={label} className="flex items-baseline justify-between gap-3 border-t border-border py-[0.7mm] text-[0.75rem] first-of-type:border-t-0">
          <span className="shrink-0 text-muted">{label}</span>
          <span className="num inline-flex min-w-0 flex-wrap items-center justify-end gap-x-1 text-right font-semibold">{value}</span>
        </div>
      ))}
    </section>
  )
}

export function MonthSheet({ title, year, recap, days, trades, kpis, prevLabel, good, bad, insight, timeZone, onDone }: Props) {
  const t = useT()
  const s = t.recap.sheet
  const r = t.recap
  const box = useRef<HTMLDivElement>(null)
  // сколько строк сделок помещается в колонку до низа листа (меряем после первой отрисовки); колонок две
  const [per, setPer] = useState<number | null>(null)
  const list = useMemo(() => [...trades].sort((a, b) => a.exit_at.localeCompare(b.exit_at)), [trades])
  const when = dtf(intlLocale(), { day: 'numeric', month: 'short', timeZone })
  const pair = (symbol: string) => {
    const q = quoteCoin(symbol)
    return q ? `${baseCoin(symbol)}/${q}` : symbol
  }

  useLayoutEffect(() => {
    if (per !== null) return
    const el = box.current
    if (!el) return
    const bottom = el.getBoundingClientRect().bottom
    setPer(Math.max(1, [...el.querySelectorAll<HTMLElement>('[data-sheet-trade]')].filter((row) => row.getBoundingClientRect().bottom <= bottom).length))
  }, [per])
  // влезает всё — все сделки; нет — последнее место во второй колонке под строку «и ещё N»
  const fit = per === null ? null : list.length <= per * 2 ? list.length : per * 2 - 1

  // лист готов — печать; после неё (и после «Отмена») лист убираем, заголовок вкладки возвращаем
  useEffect(() => {
    if (fit === null) return
    const before = document.title
    document.title = fmt(s.docTitle, { title, year })
    const done = () => {
      document.title = before
      onDone()
    }
    window.addEventListener('afterprint', done, { once: true })
    let cancelled = false
    void (document.fonts?.ready ?? Promise.resolve()).then(() =>
      requestAnimationFrame(() => {
        if (!cancelled) window.print()
      }),
    )
    return () => {
      cancelled = true
      window.removeEventListener('afterprint', done)
      document.title = before
    }
    // печать — один раз на лист
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fit])

  const shown = fit === null ? list : list.slice(0, fit)
  // все влезли — делим поровну; не все — первая колонка до низа
  const split = per === null ? shown.length : fit === list.length ? Math.ceil(list.length / 2) : per
  const cols = per === null ? [shown] : [shown.slice(0, split), shown.slice(split)]
  const total = recap.summary.totalPnl

  return createPortal(
    <div className="print-sheet" data-print-sheet data-fit={fit ?? undefined}>
      <header className="flex items-end justify-between gap-6 border-b border-border pb-[3mm]">
        <div>
          <p className="font-display text-[0.8rem] font-semibold tracking-tight">CryptoHex</p>
          <h1 className="mt-[0.5mm] text-[1.45rem] leading-tight font-semibold">
            {title} <span className="num text-muted">{year}</span>
          </h1>
        </div>
        <p className="text-[0.75rem] text-muted">{fmt(s.made, { date: formatDateShort(new Date()) })}</p>
      </header>

      <div className="mt-[4mm] flex items-end justify-between gap-6">
        <div>
          <p className="text-[0.75rem] text-muted">{r.result}</p>
          <p data-sheet-total className={`num mt-[0.5mm] text-[2.4rem] leading-none font-bold tracking-tight ${pnlClass(total)}`}>
            {formatPnl(total)}
          </p>
          {recap.prev && (
            <p className="mt-[1.5mm] text-[0.75rem] text-muted">
              <span className={`num ${pnlClass(total - recap.prev.pnl)}`}>
                {total >= recap.prev.pnl ? '▲' : '▼'} {formatPnl(total - recap.prev.pnl)}
              </span>{' '}
              {prevLabel}
            </p>
          )}
        </div>
        <dl className="flex gap-[7mm]">
          {kpis.map((k) => (
            <div key={k.label}>
              <dt className="text-[0.75rem] text-muted">{k.label}</dt>
              <dd className="num text-[1.05rem] font-bold">{k.value}</dd>
            </div>
          ))}
        </dl>
      </div>

      <section className="mt-[4mm]">
        <h2 className="mb-[1mm] text-[0.75rem] text-muted">{s.curve}</h2>
        <Curve days={days} />
      </section>

      <div className="mt-[4mm] grid grid-cols-[84mm_minmax(0,1fr)] gap-[7mm]">
        <section>
          <h2 className="mb-[1.5mm] text-[0.75rem] font-bold tracking-wide text-muted uppercase">{s.calendar}</h2>
          <MonthGrid days={days} />
        </section>
        <div className="flex flex-col gap-[2.5mm]">
          <Rows title={r.good} tone="text-profit" rows={good} />
          <Rows title={r.bad} tone="text-loss" rows={bad} />
        </div>
      </div>

      {insight && <p className="mt-[3.5mm] rounded-[1.5mm] border border-border px-[3mm] py-[2mm] text-[0.75rem]">{insight}</p>}

      <section className="mt-[4mm] flex min-h-0 flex-1 flex-col">
        <h2 className="mb-[1mm] text-[0.75rem] font-bold tracking-wide text-muted uppercase">{s.trades}</h2>
        <div ref={box} className="grid min-h-0 flex-1 grid-cols-2 gap-x-[7mm] overflow-hidden">
          {cols.map((col, ci) => (
            <div key={ci} className="min-w-0">
              <table className="w-full border-collapse text-[0.75rem]">
                <thead>
                  <tr className="text-left text-[0.75rem] text-muted">
                    <th className="py-[0.6mm] font-normal">{s.date}</th>
                    <th className="py-[0.6mm] font-normal">{s.pair}</th>
                    <th className="py-[0.6mm] font-normal">{s.side}</th>
                    <th className="py-[0.6mm] text-right font-normal">{s.pnl}</th>
                    <th className="py-[0.6mm] text-right font-normal">{s.r}</th>
                  </tr>
                </thead>
                <tbody>
                  {col.map((tr) => (
                    <tr key={tr.id} data-sheet-trade className="border-t border-border">
                      <td className="num py-[0.6mm] whitespace-nowrap text-muted">{when.format(new Date(tr.exit_at))}</td>
                      <td className="py-[0.6mm] font-semibold whitespace-nowrap">{pair(tr.symbol)}</td>
                      <td className="py-[0.6mm]">{tr.side === 'long' ? 'Long' : 'Short'}</td>
                      <td className={`num py-[0.6mm] text-right font-semibold whitespace-nowrap ${pnlClass(tr.pnl)}`}>{formatPnl(tr.pnl)}</td>
                      <td className="num py-[0.6mm] text-right whitespace-nowrap text-muted">{tr.r === null ? '—' : formatR(tr.r)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {ci === 1 && fit !== null && fit < list.length && (
                <p data-sheet-more className="border-t border-border py-[0.6mm] text-[0.75rem] text-muted">
                  {fmt(s.more, { n: list.length - fit })}
                </p>
              )}
            </div>
          ))}
        </div>
      </section>

      <footer className="mt-[3mm] border-t border-border pt-[2mm] text-[0.75rem] text-muted">{s.footer}</footer>
    </div>,
    document.body,
  )
}
