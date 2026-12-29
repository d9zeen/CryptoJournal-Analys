/**
 * Чек «Принято» (владелец 29.12.2026: «когда подтвердил почту — будет чек, что принято, типа approved»): человек нажал в письме
 * «Подтвердить почту», вернулся на сайт уже вошедшим (lib/confirmed) — из прорези печатается чек: аккаунт, до какого числа Pro Plus,
 * «Итого 0 $», и на него падает штамп. Дальше — «Открыть дневник». Бумага — та же, что у чека сделки (.receipt-* в theme.css).
 * Через Google почту подтверждать не нужно — там сразу дневник, без чека.
 */
import { useEffect, useState, type CSSProperties } from 'react'
import { Link, Navigate } from 'react-router'
import { fmt, useT } from '@/i18n'
import { useAuth } from './AuthProvider'
import { useProfile } from '@/features/settings/api'
import { formatDateShort, formatDateTime, formatPlanPrice } from '@/lib/format'
import { confirmedLately, confirmedSeen, justConfirmed } from '@/lib/confirmed'
import { prefersReducedMotion } from '@/lib/motion'
import { useAuthScene } from './AuthSplit'

const PRINT_MS = 1200
/** профиль не отвечает — дольше не ждём, печатаем без срока тарифа */
const WAIT_MS = 2500
const PRINT = { '--print': `${PRINT_MS}ms`, '--print-delay': '0.15s', '--sway': 'receipt-swing', '--sway-time': 1.3 } as CSSProperties

export function ConfirmedPage() {
  const t = useT()
  const c = t.auth.confirmed
  const { user } = useAuth()
  const profile = useProfile()
  const [now] = useState(() => new Date())
  const [stamped, setStamped] = useState(false)
  // срок пробного — из профиля; не загрузился — чек печатаем без строк про тариф, а не держим человека
  const [waited, setWaited] = useState(false)
  useEffect(() => {
    const id = window.setTimeout(() => setWaited(true), WAIT_MS)
    return () => window.clearTimeout(id)
  }, [])
  const ready = waited || !profile.isPending
  useEffect(() => {
    if (!ready) return
    const id = window.setTimeout(() => setStamped(true), prefersReducedMotion() ? 0 : PRINT_MS + 300)
    return () => window.clearTimeout(id)
  }, [ready])

  useAuthScene({ email: user?.email ?? '', side: 'signup', eye: stamped ? 'approved' : 'printing', failed: false, box: null })

  const confirmedAt = user?.email_confirmed_at
  if (!justConfirmed() && !confirmedLately(confirmedAt)) return <Navigate to="/dashboard" replace />

  const p = profile.data
  const until = p?.plan === 'pro_plus' && p.plan_trial && p.plan_until && Date.parse(p.plan_until) > now.getTime() ? p.plan_until : null
  const free = formatPlanPrice(0)
  return (
    <section data-confirmed={stamped ? 'approved' : 'printing'} data-receipts={ready ? 'print' : 'wait'} className="mt-3">
      <div aria-hidden className="relative z-10 h-3 rounded-full border border-border bg-surface-2" />
      <div className="receipt-clip mx-3 -mt-3" style={PRINT}>
        <div className="receipt-sway">
          <div className="receipt-feed">
            <div className="receipt bg-paper px-6 pt-9 pb-10 text-paper-ink">
              <h1 className="text-xl leading-tight font-semibold">{c.title}</h1>
              <p className="num mt-0.5 text-sm opacity-80">{formatDateTime(confirmedAt ?? now.toISOString())}</p>
              <dl className="mt-3 border-t border-dashed border-current/40 pt-2 text-sm">
                <Row label={c.account} value={user?.email ?? ''} />
              </dl>
              {p && (
                <dl className="mt-2 border-t border-dashed border-current/40 pt-2 text-sm">
                  {until && <Row label={fmt(c.trial, { date: formatDateShort(until) })} value={free} />}
                  <Row label={until ? c.then : c.basic} value={free} />
                </dl>
              )}
              <div className="relative mt-2 border-t border-dashed border-current/40 pt-4">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="font-semibold">{c.total}</span>
                  <span className="num text-4xl leading-tight font-semibold">{free}</span>
                </div>
                <p className="mt-0.5 text-right text-sm opacity-80">{c.noCard}</p>
                {stamped && (
                  <span data-stamp className="receipt-approved absolute top-3 left-[24%] rounded-md border-[3px] border-current px-3 py-0.5 text-2xl font-bold">
                    {c.stamp}
                  </span>
                )}
              </div>
              <Link
                to="/dashboard"
                replace
                onClick={confirmedSeen}
                className="mt-5 flex w-full items-center justify-center rounded-lg bg-paper-ink px-4 py-2.5 text-sm font-semibold text-paper transition-[opacity,transform] hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-paper-ink active:scale-[0.98]"
              >
                {c.open}
              </Link>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1">
      <dt className="shrink-0">{label}</dt>
      <dd className="num min-w-0 text-right font-semibold break-all">{value}</dd>
    </div>
  )
}
