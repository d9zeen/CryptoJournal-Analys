/**
 * Первый вход: сделок ещё нет (вариант B владельца 26.12.2026 — «Пустая статистика»).
 * Человек сразу видит свою страницу «Статистики», только пустую: показатели с прочерками,
 * депозит — настоящий (или кнопка «Указать депозит»), на месте кривой капитала — бледная кривая-набросок,
 * поверх неё окошко «Здесь появится ваша статистика»: биржи, три способа начать, ключ только для чтения
 * и три шага настройки (отмечаются по-настоящему: биржа подключена, депозит указан).
 * Ниже (от 1024px) — пустые «Последние сделки» и настоящий мини-календарь месяца.
 * Выдуманных цифр нет — только форма будущей статистики. Кривая рисуется один раз (.welcome-draw),
 * при «уменьшить движение» — сразу готовая.
 */
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { fmt, useT } from '@/i18n'
import { Button } from '@/components/ui/Button'
import { ExchangeLogo } from '@/components/ExchangeLogo'
import { formatUsd } from '@/lib/format'
import { welcomeTrades } from '@/features/landing/demo'
import { useConnections } from '@/features/connections/api'
import { useProfile } from '@/features/settings/api'
import { exchangeName } from '@/lib/exchanges'
import { useTimeZone } from '@/lib/useTimeZone'
import { big, HalfGauge, Widget } from './Widgets'
import { MiniCalendar } from './Blocks'

/** Биржи, которые подключаются сами (ключ или адрес); остальные — файлом */
const EXCHANGES = ['bybit', 'binance', 'okx', 'bingx', 'bitget', 'hyperliquid', 'polymarket'] as const

export function Welcome() {
  const t = useT()
  const w = t.dashboard.welcome
  const navigate = useNavigate()
  const tz = useTimeZone()
  const { data: conns } = useConnections()
  const { data: profile } = useProfile()
  const deposit = profile?.starting_balance && profile.starting_balance > 0 ? profile.starting_balance : null
  // шаги отмечаются по-настоящему: биржа подключена (сделки ещё в пути) / депозит указан
  const done = [Boolean(conns?.length), deposit !== null, false]
  const connected = conns?.length ? [...new Set(conns.map((c) => exchangeName(c.exchange, t.exchange.other)))].join(', ') : null

  return (
    <div className="flex flex-col gap-4">
      <EmptyKpis deposit={deposit} onDeposit={() => navigate('/settings#trading')} />

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px] 2xl:grid-cols-[minmax(0,1fr)_420px]">
      <section data-welcome-stage className="rise relative isolate flex min-h-[480px] flex-col overflow-hidden rounded-xl border border-border bg-surface [--i:4]">
        <div className="relative z-10 px-5 pt-4">
          <h2 className="font-semibold">{t.dashboard.charts.equity}</h2>
          <p className="mt-0.5 text-xs text-muted">{t.dashboard.charts.equityHintUsd}</p>
        </div>
        <GhostCurve />

        <div className="relative z-10 grid flex-1 place-items-center px-4 pt-6 pb-8 sm:px-8">
          <div
            data-welcome-panel
            className="w-full max-w-[620px] rounded-2xl border border-border bg-surface p-6 shadow-[0_28px_56px_-30px_color-mix(in_srgb,var(--color-text)_45%,transparent)] sm:p-8"
          >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <div className="flex">
                {EXCHANGES.map((id) => (
                  <ExchangeLogo key={id} id={id} className="-ml-2 size-9 rounded-xl ring-[3px] ring-surface first:ml-0" />
                ))}
              </div>
              <span className="text-sm text-muted">{w.orFile}</span>
            </div>

            <h3 className="mt-6 text-2xl font-semibold tracking-tight text-balance sm:text-[1.875rem] sm:leading-tight">{w.stageTitle}</h3>
            <p className="mt-2 max-w-[48ch] text-[0.9375rem] leading-relaxed text-muted">
              {connected ? fmt(w.connected, { list: connected }) : w.stageText}
            </p>

            <div className="mt-6 flex flex-wrap gap-2">
              {!connected && (
                <Button className="w-full !px-5 !py-3 !text-[0.9375rem] sm:w-auto" onClick={() => navigate('/import#connections')}>
                  {w.paths.api}
                </Button>
              )}
              <Button variant="secondary" className="w-full !px-5 !py-3 !text-[0.9375rem] sm:w-auto" onClick={() => navigate('/import')}>
                {w.paths.file}
              </Button>
              <Button variant="ghost" className="w-full !px-4 !py-3 !text-[0.9375rem] sm:w-auto" onClick={() => navigate('/trades/new')}>
                {w.paths.manual}
              </Button>
            </div>

            <p className="mt-5 flex items-start gap-2 text-sm text-accent">
              <svg viewBox="0 0 24 24" className="mt-0.5 size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M12 3l7.5 3v5.5c0 4.6-3.2 8.4-7.5 9.5-4.3-1.1-7.5-4.9-7.5-9.5V6z" />
                <path d="M8.75 12.25l2.25 2.25 4.25-4.75" />
              </svg>
              {w.safeShort}
            </p>

            <SetupSteps done={done} onDeposit={() => navigate('/settings#trading')} />
          </div>
        </div>
      </section>

      {/* как на настоящей «Статистике»: последние сделки и месяц — пока пустые; на телефоне не нужны */}
      <div className="hidden gap-4 lg:grid lg:grid-cols-2 xl:grid-cols-1">
        <EmptyRecent />
        <MiniCalendar timeZone={tz} i={6} />
      </div>
      </div>
    </div>
  )
}

/* ───────── Показатели: форма настоящих карточек, вместо чисел — прочерк ───────── */

function EmptyKpis({ deposit, onDeposit }: { deposit: number | null; onDeposit: () => void }) {
  const t = useT()
  const k = t.dashboard.kpi
  const g = t.dashboard.welcome.empty
  // место будущего числа: спокойная плашка той же высоты, что цифра (без мерцания — это не загрузка)
  const dash = <div aria-hidden className="h-7 w-28 rounded-md bg-surface-2 sm:h-8" />
  return (
    <div data-welcome-kpis className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Widget label={k.totalPnl} hint={k.hints.totalPnl} i={0}>
        {dash}
        <Note>{g.pnl}</Note>
      </Widget>
      <Widget label={k.tradeWinrate} hint={k.hints.tradeWinrate} i={1}>
        <div className="flex items-start justify-between gap-2">
          <div className="h-7 w-20 rounded-md bg-surface-2 sm:h-8" aria-hidden />
          <HalfGauge a={0} b={0} />
        </div>
        <Note>{g.winrate}</Note>
      </Widget>
      <Widget label={k.profitFactor} hint={k.hints.profitFactor} i={2}>
        {dash}
        <Note>{g.pf}</Note>
      </Widget>
      <Widget label={g.deposit} hint={g.depositHint} i={3}>
        {deposit !== null ? (
          <>
            <div className={`${big} leading-7 sm:leading-8`}>{formatUsd(deposit)}</div>
            <p className="mt-auto flex items-center gap-1.5 text-xs text-accent">
              <svg viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth={2.2} aria-hidden>
                <path d="M3.5 8.5l3 3 6-7" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              {g.depositSet}
            </p>
          </>
        ) : (
          <>
            {dash}
            <button type="button" onClick={onDeposit} className="mt-auto self-start text-xs font-semibold text-primary hover:underline">
              {g.depositAdd} →
            </button>
          </>
        )}
      </Widget>
    </div>
  )
}

const Note = ({ children }: { children: ReactNode }) => <p className="mt-auto text-xs text-muted">{children}</p>

/* ───────── Три шага настройки — внизу окошка ───────── */

function SetupSteps({ done, onDeposit }: { done: boolean[]; onDeposit: () => void }) {
  const t = useT()
  const w = t.dashboard.welcome
  const current = done.indexOf(false)
  const items = [
    { label: w.stepShort.connect, title: w.steps.connect.title },
    { label: w.stepShort.balance, title: w.steps.balance.title, onClick: done[1] ? undefined : onDeposit },
    { label: w.stepShort.review, title: w.steps.review.text },
  ]
  return (
    <div className="mt-7 border-t border-border pt-5">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-sm font-semibold">{w.start}</p>
        <span className="num text-xs text-muted">{fmt(w.stepsDone, { n: current + 1 })}</span>
      </div>
      <ol className="mt-4 grid grid-cols-3">
        {items.map((s, i) => {
          const state = done[i] ? 'done' : i === current ? 'now' : 'next'
          const dot = (
            <span
              className={`num relative z-10 flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold ring-4 ring-surface ${
                state === 'done' ? 'bg-primary/15 text-primary-ink' : state === 'now' ? 'bg-primary text-on-primary' : 'border border-border bg-surface-2 text-muted'
              }`}
            >
              {state === 'done' ? (
                <svg viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth={2.2} role="img" aria-label={w.done}>
                  <path d="M3.5 8.5l3 3 6-7" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              ) : (
                i + 1
              )}
            </span>
          )
          const text = <span className={`text-sm ${state === 'next' ? 'text-muted' : 'font-medium'}`}>{s.label}</span>
          return (
            <li key={s.label} data-step={state} title={s.title} className="relative flex flex-col items-start gap-2">
              {i < items.length - 1 && (
                <span aria-hidden className={`absolute top-3.5 right-0 left-0 h-0.5 -translate-y-1/2 ${done[i] ? 'bg-primary/40' : 'bg-border'}`} />
              )}
              {s.onClick ? (
                <button type="button" onClick={s.onClick} className="group flex flex-col items-start gap-2 rounded-md text-left">
                  {dot}
                  <span className="group-hover:text-primary group-hover:underline">{text}</span>
                </button>
              ) : (
                <>
                  {dot}
                  {text}
                </>
              )}
            </li>
          )
        })}
      </ol>
    </div>
  )
}

/* ───────── Кривая-набросок за окошком ───────── */

/** Размер элемента в пикселях — рисуем в настоящих пикселях: точка круглая, линия ровной толщины */
function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const read = () => setSize({ w: el.clientWidth, h: el.clientHeight })
    read()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return { ref, ...size }
}

/** Плавная кривая через точки (как type="monotone" у настоящего графика, только проще) */
function smoothPath(pts: [number, number][]): string {
  if (!pts.length) return ''
  let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i]
    const p1 = pts[i]
    const p2 = pts[i + 1]
    const p3 = pts[i + 2] ?? p2
    const c1x = p1[0] + (p2[0] - p0[0]) / 6
    const c1y = p1[1] + (p2[1] - p0[1]) / 6
    const c2x = p2[0] - (p3[0] - p1[0]) / 6
    const c2y = p2[1] - (p3[1] - p1[1]) / 6
    d += `C${c1x.toFixed(1)} ${c1y.toFixed(1)} ${c2x.toFixed(1)} ${c2y.toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`
  }
  return d
}

/** Форма кривой — сглаженный рост демо-сделок (каждые 4 сделки — точка); без осей и сумм: это набросок, не данные */
function useGhostShape(): number[] {
  return useMemo(() => {
    let c = 0
    const cum = [0, ...welcomeTrades(20261226).map((tr) => (c += tr.pnl))]
    const pts = cum.filter((_, i) => i % 4 === 0 || i === cum.length - 1)
    const max = Math.max(...pts)
    const min = Math.min(0, ...pts)
    return pts.map((v) => (v - min) / (max - min || 1))
  }, [])
}

function GhostCurve() {
  const { ref, w: W, h: H } = useSize<HTMLDivElement>()
  const id = useId().replace(/:/g, '')
  const shape = useGhostShape()
  const padL = 24
  const padR = 40
  const lines = [0.12, 0.37, 0.62, 0.87]
  const pts: [number, number][] = shape.map((v, i) => [padL + (i / (shape.length - 1)) * (W - padL - padR), H - 28 - v * (H - 60)])
  const line = W ? smoothPath(pts) : ''
  const [ex, ey] = pts[pts.length - 1] ?? [0, 0]
  return (
    <div ref={ref} aria-hidden className="pointer-events-none absolute inset-x-0 top-[22%] bottom-0 z-0">
      {W > 0 && H > 0 && (
        <svg width={W} height={H} className="welcome-draw block overflow-visible">
          <defs>
            <linearGradient id={`${id}f`} x1="0" y1="0" x2="0" y2="1">
              <stop offset={0} stopColor="var(--color-chart)" stopOpacity={0.18} />
              <stop offset={1} stopColor="var(--color-chart)" stopOpacity={0} />
            </linearGradient>
          </defs>
          {lines.map((k) => (
            <line key={k} x1={padL} x2={W - padL} y1={k * H} y2={k * H} stroke="var(--color-border)" strokeDasharray="3 6" />
          ))}
          <path className="welcome-fill" d={`${line}L${ex.toFixed(1)} ${H}L${padL} ${H}Z`} fill={`url(#${id}f)`} />
          <path
            className="welcome-line"
            d={line}
            pathLength={1}
            fill="none"
            stroke="var(--color-chart)"
            strokeOpacity={0.6}
            strokeWidth={2.5}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle className="welcome-dot" cx={ex} cy={ey} r={5} fill="var(--color-chart)" stroke="var(--color-surface)" strokeWidth={2.5} style={{ transformOrigin: `${ex}px ${ey}px` } as CSSProperties} />
        </svg>
      )}
    </div>
  )
}

/* ───────── Пустые «Последние сделки» ───────── */

function EmptyRecent() {
  const t = useT()
  const widths = ['w-24', 'w-20', 'w-28', 'w-16']
  return (
    <section data-welcome-recent className="rise flex h-full flex-col rounded-xl border border-border bg-surface p-4 [--i:5]">
      <h2 className="font-semibold">{t.dashboard.recent.title}</h2>
      <ul className="mt-2 flex-1 divide-y divide-border">
        {widths.map((wd, i) => (
          <li key={i} className="flex items-center justify-between gap-3 py-3" style={{ opacity: 1 - i * 0.2 }}>
            <span className="flex items-center gap-3">
              <span className="h-2.5 w-10 rounded-full bg-surface-2" />
              <span className="size-6 rounded-full bg-surface-2" />
              <span className={`h-2.5 rounded-full bg-surface-2 ${wd}`} />
            </span>
            <span className="h-2.5 w-16 rounded-full bg-surface-2" />
          </li>
        ))}
      </ul>
      <p className="mt-2 text-sm text-muted">{t.dashboard.welcome.empty.recent}</p>
    </section>
  )
}
