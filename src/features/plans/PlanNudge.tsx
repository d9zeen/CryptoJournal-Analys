/**
 * Подсказка у пилюли тарифа (владелец 20.12.2026: вариант C — маленькая карточка, текст «Пусть сделки пишутся сами» — всем).
 * Кому: Basic, пробный период и тариф, который кончается через 7 дней и меньше (+ админ — чтобы видеть). Гостю демо — нет.
 * Когда (владелец 20.12.2026, вторая версия): при открытии приложения и не чаще раза в 10 часов —
 * открыл сайт, прошло 10 часов с прошлого показа → через 1,5 с карточка на 6 секунд (под мышкой не уходит);
 * сайт открыт дольше 10 часов — показ ещё раз. Когда показали — localStorage cj-plan-nudge (время показа).
 * Отключить совсем — «Настройки → Оформление» (cj-plan-nudge-off, usePlanNudgeOff / setPlanNudgeOff).
 */
import { useEffect, useState, useSyncExternalStore } from 'react'
import { Link } from 'react-router'
import { fmt, useT } from '@/i18n'
import { PLANS, periodMonthly } from '@/lib/plans'
import { formatPlanPrice } from '@/lib/format'

export const NUDGE_KEY = 'cj-plan-nudge'
export const NUDGE_OFF_KEY = 'cj-plan-nudge-off'
/** не чаще раза в 10 часов; через сколько после открытия показать и сколько висит */
export const NUDGE_EVERY_MS = 10 * 60 * 60 * 1000
export const NUDGE_DELAY_MS = 1_500
export const NUDGE_SHOW_MS = 6_000

function lastShown(): number {
  try {
    return Number(localStorage.getItem(NUDGE_KEY)) || 0
  } catch {
    return 0
  }
}

function markShown() {
  try {
    localStorage.setItem(NUDGE_KEY, String(Date.now()))
  } catch {
    /* хранилища нет — покажем при следующем открытии снова */
  }
}

// выключатель в «Оформлении» — общий для всех вкладок этой страницы (как «Скрыть суммы» в lib/privacy.ts)
function readOff(): boolean {
  try {
    return globalThis.localStorage?.getItem(NUDGE_OFF_KEY) === '1'
  } catch {
    return false
  }
}
let off = readOff()
const listeners = new Set<() => void>()
const getOff = () => off
const subscribe = (f: () => void) => {
  listeners.add(f)
  return () => listeners.delete(f)
}

export function setPlanNudgeOff(v: boolean): void {
  if (v === off) return
  off = v
  try {
    globalThis.localStorage?.setItem(NUDGE_OFF_KEY, v ? '1' : '0')
  } catch {
    /* нет хранилища — просто не запомнится */
  }
  listeners.forEach((f) => f())
}

export function usePlanNudgeOff(): boolean {
  return useSyncExternalStore(subscribe, getOff, getOff)
}

export function PlanNudge({ enabled }: { enabled: boolean }) {
  const t = useT()
  const n = t.plans.nudge
  const disabled = usePlanNudgeOff()
  const [shown, setShown] = useState(false)
  const [hover, setHover] = useState(false)

  // открыли приложение — 10 часов с прошлого показа прошло? Через 1,5 с показываем; иначе ждём, сколько осталось
  useEffect(() => {
    if (!enabled || disabled || shown) return
    let id = 0
    const wait = (ms: number) => {
      id = window.setTimeout(() => {
        if (document.hidden) return wait(60_000)
        const left = lastShown() + NUDGE_EVERY_MS - Date.now()
        if (left > 0) return wait(Math.min(left, NUDGE_EVERY_MS))
        markShown()
        setShown(true)
      }, ms)
    }
    const left = lastShown() + NUDGE_EVERY_MS - Date.now()
    wait(left > 0 ? Math.min(left, NUDGE_EVERY_MS) : NUDGE_DELAY_MS)
    return () => window.clearTimeout(id)
  }, [enabled, disabled, shown])

  // висит 6 секунд; под мышкой — не уходит
  useEffect(() => {
    if (!shown || hover) return
    const id = window.setTimeout(() => setShown(false), NUDGE_SHOW_MS)
    return () => window.clearTimeout(id)
  }, [shown, hover])

  if (!enabled || disabled || !shown) return null
  const close = () => {
    setShown(false)
    setHover(false)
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
