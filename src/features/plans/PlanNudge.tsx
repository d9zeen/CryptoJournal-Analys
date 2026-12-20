/**
 * Подсказка у пилюли тарифа (владелец 20.12.2026: «подсказка, что тут переходить на оплату — всплывает раз в 30 секунд на какое-то время и уходит»;
 * выбран вариант C — маленькая карточка, текст со второго снимка — всем).
 * Кому: Basic, пробный период и тариф, который кончается через 7 дней и меньше (+ админ — чтобы видеть). Гостю демо — нет.
 * Как: 30 секунд на открытой вкладке — карточка на 6 секунд (под мышкой не уходит), потом снова 30 секунд.
 * «✕» или «Выбрать тариф» — до завтра не показываем (localStorage cj-plan-nudge — до какого времени скрыта).
 */
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { fmt, useT } from '@/i18n'
import { PLANS, periodMonthly } from '@/lib/plans'
import { formatPlanPrice } from '@/lib/format'

export const NUDGE_KEY = 'cj-plan-nudge'
/** пауза между показами и сколько висит */
export const NUDGE_EVERY_MS = 30_000
export const NUDGE_SHOW_MS = 6_000

function hiddenUntil(): number {
  try {
    return Number(localStorage.getItem(NUDGE_KEY)) || 0
  } catch {
    return 0
  }
}

/** скрыть до следующей полуночи по местному времени */
function hideTillTomorrow() {
  const d = new Date()
  d.setHours(24, 0, 0, 0)
  try {
    localStorage.setItem(NUDGE_KEY, String(d.getTime()))
  } catch {
    /* хранилища нет — просто закроем */
  }
}

export function PlanNudge({ enabled }: { enabled: boolean }) {
  const t = useT()
  const n = t.plans.nudge
  const [shown, setShown] = useState(false)
  const [hover, setHover] = useState(false)
  const [off, setOff] = useState(() => hiddenUntil() > Date.now())

  // ждём 30 секунд (только пока вкладка открыта) → показываем
  useEffect(() => {
    if (!enabled || off || shown) return
    let id = 0
    const wait = (ms: number) => {
      id = window.setTimeout(() => {
        if (document.hidden) return wait(NUDGE_EVERY_MS)
        if (hiddenUntil() > Date.now()) return setOff(true)
        setShown(true)
      }, ms)
    }
    wait(NUDGE_EVERY_MS)
    return () => window.clearTimeout(id)
  }, [enabled, off, shown])

  // висит 6 секунд; под мышкой — не уходит
  useEffect(() => {
    if (!shown || hover) return
    const id = window.setTimeout(() => setShown(false), NUDGE_SHOW_MS)
    return () => window.clearTimeout(id)
  }, [shown, hover])

  if (!enabled || off || !shown) return null
  const close = () => {
    hideTillTomorrow()
    setOff(true)
    setShown(false)
  }
  const price = formatPlanPrice(periodMonthly(PLANS[1], 12))
  return (
    <div
      data-plan-nudge
      role="note"
      aria-label={n.title}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      className="rise absolute top-full left-0 z-30 mt-2 w-60 rounded-xl border border-border bg-surface px-3 py-2.5 shadow-xl"
    >
      <span aria-hidden className="absolute -top-[5px] left-5 size-2.5 rotate-45 border-t border-l border-border bg-surface" />
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-sm font-semibold text-text">{n.title}</p>
        <button type="button" onClick={close} aria-label={n.close} title={n.close} className="-m-1.5 shrink-0 rounded-md p-1.5 text-xs text-muted transition-colors hover:text-text">
          ✕
        </button>
      </div>
      <p className="mt-0.5 text-xs leading-snug text-muted">{fmt(n.text, { price })}</p>
      <Link
        to="/settings#plan"
        onClick={close}
        className="mt-2 inline-flex rounded-lg bg-primary px-2.5 py-1 text-xs font-semibold text-on-primary transition-opacity hover:opacity-90"
      >
        {n.cta}
      </Link>
    </div>
  )
}
