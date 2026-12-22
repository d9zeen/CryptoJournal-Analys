/**
 * «Настройки → Аккаунт»: профиль, подписка (тарифы и оплата — /settings#plan), вход и защита, данные.
 * На телефоне внизу — поддержка, выход и (админу) админка: в шапке и нижнем меню телефона их нет.
 */
import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import { fmt, plural, useLang, useT } from '@/i18n'
import { useAuth } from '@/features/auth/AuthProvider'
import { useIsAdmin } from '@/features/admin/api'
import { useConnections } from '@/features/connections/api'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { SelectField, TextField } from '@/components/ui/Field'
import { formatDateShort, formatPlanPrice } from '@/lib/format'
import { SUPPORT_EMAIL, supportUrl } from '@/lib/links'
import { DEFAULT_MONTHS, MAIN_PLAN, periodMonthly, planInfo, PLANS, planTerm, type PlanInfo, type PlanTerm } from '@/lib/plans'
import type { Plan } from '@/types/db'
import { dbErrorMessage } from '@/lib/errors'
import { SecurityBlock } from './AccountSecurity'
import { useProfile, useUpdateProfile, useUsage } from './api'
import { deleteAllTrades, deleteMyAccount, downloadNotesCsv, downloadTradesCsv } from './dataApi'
import { Block, Line, ROWS } from './parts'

const LINK_BUTTON =
  'inline-flex items-center justify-center rounded-lg border border-border bg-surface-2 px-4 py-2.5 text-sm font-semibold text-text transition-colors hover:border-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'

const BUY_BUTTON =
  'inline-flex items-center justify-center rounded-lg border border-transparent bg-primary px-4 py-2.5 text-sm font-semibold text-on-primary transition-colors hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'

export function AccountTab() {
  const { isGuest } = useAuth()
  return (
    // сверху профиль (треть) и подписка с покупкой (две трети), ниже защита и данные пополам
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:gap-6 xl:grid-cols-6">
      <ProfileBlock />
      <PlanBlock />
      {/* у гостя демо нет ни пароля, ни почты */}
      {!isGuest && <SecurityBlock />}
      <DataBlock wide={isGuest} />
      <PhoneBlock />
    </div>
  )
}

function ProfileBlock() {
  const t = useT()
  const s = t.settings
  const { user } = useAuth()
  const { data: profile } = useProfile()
  const update = useUpdateProfile()
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const timezones = useMemo(() => {
    const list = Intl.supportedValuesOf('timeZone')
    return list.includes('UTC') ? list : ['UTC', ...list]
  }, [])
  // пока сохраняется — в поле уже новый пояс, не вышло — вернётся прежний
  const tz = (update.isPending ? update.variables?.timezone : undefined) ?? profile?.timezone ?? 'UTC'

  async function save(timezone: string) {
    setMsg(null)
    try {
      await update.mutateAsync({ timezone })
      setMsg({ ok: true, text: t.common.saved })
    } catch (e) {
      setMsg({ ok: false, text: dbErrorMessage(e, t) })
    }
  }

  return (
    <Block name="profile" title={s.profile} className="xl:col-span-2">
      <div className="flex flex-col gap-5">
        <TextField label={s.email} value={user?.email ?? ''} readOnly disabled hint={s.emailHint} />
        <SelectField label={s.timezone} hint={msg?.ok ? msg.text : s.timezoneHint} value={tz} disabled={!profile || update.isPending} onChange={(e) => void save(e.target.value)}>
          {(timezones.includes(tz) ? timezones : [tz, ...timezones]).map((z) => (
            <option key={z} value={z}>
              {z}
            </option>
          ))}
        </SelectField>
      </div>
      {msg && !msg.ok && <Alert tone="error">{msg.text}</Alert>}
    </Block>
  )
}

/** Что предложить у подписки: админу и Basic / пробному — оба тарифа, на Pro — продлить или перейти выше, на Pro Plus — только продлить; бессрочный продлевать нечего */
function planOffers(plan: Plan, term: PlanTerm | null, admin: boolean): PlanInfo[] {
  const paid = PLANS.filter((p) => p.price > 0)
  if (admin || plan === 'free' || term?.kind === 'trial') return paid
  return paid.filter((p) => (p.id === plan ? term !== null : plan === 'pro'))
}

/** Тариф с ценой и кнопкой — сразу в окно покупки (/settings?pay=…#plan) */
function Offer({ plan, renew }: { plan: PlanInfo; renew: boolean }) {
  const t = useT()
  const a = t.settings.accountPlan
  const main = plan.id === MAIN_PLAN
  return (
    // телефон — одной строкой (название и цена слева, кнопка справа), шире — плиткой с описанием
    <div
      data-offer={plan.id}
      className={`flex min-w-0 items-center justify-between gap-3 rounded-lg border p-4 sm:flex-col sm:items-stretch sm:p-5 ${main ? 'border-primary bg-primary/5' : 'border-border'}`}
    >
      <div className="flex min-w-0 flex-col gap-1">
        <h3 className="font-semibold">{t.plans.names[plan.id]}</h3>
        <p className="flex flex-wrap items-baseline gap-x-1.5">
          <span className="num text-xl font-semibold sm:text-2xl">{formatPlanPrice(periodMonthly(plan, DEFAULT_MONTHS))}</span>
          <span className="text-sm text-muted">{a.perMonth}</span>
        </p>
        <p className="hidden text-sm text-pretty text-muted sm:block">{t.plans.cards.desc[plan.id]}</p>
      </div>
      <Link
        to={{ search: `?pay=${plan.id}`, hash: '#plan' }}
        aria-label={`${renew ? t.plans.cards.renew : t.plans.cards.buy} ${t.plans.names[plan.id]}`}
        className={`shrink-0 ${main ? BUY_BUTTON : LINK_BUTTON}`}
      >
        {renew ? t.plans.cards.renew : t.plans.cards.buy}
      </Link>
    </div>
  )
}

function PlanBlock() {
  const t = useT()
  const { isGuest } = useAuth()
  const a = t.settings.accountPlan
  const { data: usage } = useUsage()
  const { data: profile } = useProfile()
  const { data: conns } = useConnections()
  const { data: isAdmin } = useIsAdmin()
  const term = usage ? planTerm(profile, usage.plan) : null
  const max = isAdmin ? null : usage ? planInfo(usage.plan).connections : null
  // Basic: 80 % лимита сделок — цветом предупреждения
  const near = usage?.trade_limit != null && usage.trades_created >= usage.trade_limit * 0.8
  const n = conns?.length ?? 0
  const offers = isGuest || !usage ? [] : planOffers(usage.plan, term, Boolean(isAdmin))
  return (
    <Block
      name="plan"
      className="xl:col-span-4"
      title={t.settings.planTitle}
      right={
        <Link to="#plan" className={LINK_BUTTON}>
          {a.open}
        </Link>
      }
    >
      <div className={offers.length ? 'grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:gap-8' : 'contents'}>
        <div className="flex flex-col gap-5">
          <div>
            <div className="font-display text-4xl font-semibold">{usage ? t.plans.names[usage.plan] : '…'}</div>
            {term && (
              <p className="mt-2 text-sm text-muted">
                {term.kind === 'trial' ? fmt(a.trial, { days: plural(term.daysLeft, t.plans.daysN) }) : fmt(a.until, { date: formatDateShort(term.until) })}
              </p>
            )}
          </div>
          <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted">{a.trades}</dt>
            <dd data-usage data-warn={near || undefined} className={`text-right font-semibold ${near ? 'text-warning' : ''}`}>
              {!usage ? '…' : usage.trade_limit === null ? fmt(a.unlimited, { n: usage.trades_created }) : fmt(a.of, { n: usage.trades_created, max: usage.trade_limit })}
            </dd>
            <dt className="text-muted">{a.exchanges}</dt>
            <dd className="text-right font-semibold">{max ? fmt(a.of, { n, max }) : n}</dd>
          </dl>
        </div>
        {offers.length > 0 && (
          <div className="flex flex-col gap-3">
            <div className={`grid flex-1 gap-3 ${offers.length > 1 ? 'sm:grid-cols-2' : ''}`}>
              {offers.map((p) => (
                <Offer key={p.id} plan={p} renew={p.id === usage?.plan && term?.kind === 'paid'} />
              ))}
            </div>
            <p className="text-xs text-muted">{a.yearNote}</p>
          </div>
        )}
      </div>
    </Block>
  )
}

type Msg = { ok: boolean; text: string } | null

function DataBlock({ wide }: { wide: boolean }) {
  const t = useT()
  const d = t.settings.data
  const { isGuest } = useAuth()
  const [busy, setBusy] = useState<'trades' | 'notes' | null>(null)
  const [msg, setMsg] = useState<Msg>(null)

  async function download(kind: 'trades' | 'notes') {
    setBusy(kind)
    setMsg(null)
    try {
      const n = await (kind === 'trades' ? downloadTradesCsv() : downloadNotesCsv())
      setMsg({ ok: true, text: fmt(kind === 'trades' ? d.exported : d.exportedNotes, { n }) })
    } catch (e) {
      setMsg({ ok: false, text: dbErrorMessage(e, t) })
    }
    setBusy(null)
  }

  return (
    <Block name="data" title={d.title} className={wide ? 'xl:col-span-6' : 'xl:col-span-3'}>
      <div className={ROWS}>
        <Line
          title={d.exportTitle}
          sub={d.exportHint}
          action={
            <>
              <Button variant="secondary" aria-label={d.export} loading={busy === 'trades'} disabled={busy !== null} onClick={() => void download('trades')}>
                {d.exportShort}
              </Button>
              {/* заметки дня из календаря — отдельным файлом (у них свои колонки: день, текст) */}
              <Button variant="secondary" aria-label={d.exportNotes} loading={busy === 'notes'} disabled={busy !== null} onClick={() => void download('notes')}>
                {d.exportNotesShort}
              </Button>
            </>
          }
          more={msg && <Alert tone={msg.ok ? 'success' : 'error'}>{msg.text}</Alert>}
        />
        {!isGuest && <StartOver />}
        {!isGuest && <DeleteAccount />}
      </div>
    </Block>
  )
}

/** Опасное действие: кнопка → под строкой поле «введите …» → кнопка подтверждения */
function Danger({
  name, title, sub, start, startLabel, warn, label, expected, confirm, variant, onConfirm,
}: {
  name: string
  title: string
  sub: string
  start: string
  startLabel: string
  warn: string
  label: string
  expected: string
  confirm: string
  variant: 'secondary' | 'dangerOutline'
  onConfirm: () => Promise<string | void>
}) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<Msg>(null)
  const ok = expected !== '' && typed.trim().toLowerCase() === expected.toLowerCase()

  async function run() {
    setBusy(true)
    setMsg(null)
    try {
      const text = await onConfirm()
      setOpen(false)
      setTyped('')
      if (text) setMsg({ ok: true, text })
    } catch (e) {
      setMsg({ ok: false, text: dbErrorMessage(e, t) })
    }
    setBusy(false)
  }

  return (
    <Line
      data-danger={name}
      title={title}
      sub={sub}
      action={
        open ? undefined : (
          <Button
            variant={variant}
            aria-label={startLabel}
            onClick={() => {
              setMsg(null)
              setOpen(true)
            }}
          >
            {start}
          </Button>
        )
      }
      more={
        (open || msg) && (
          <>
            {open && (
              <form
                className="flex flex-col gap-3"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (ok) void run()
                }}
              >
                <p className="text-sm">{warn}</p>
                <TextField label={label} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoCapitalize="none" autoFocus />
                <div className="flex flex-wrap justify-end gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => {
                      setOpen(false)
                      setTyped('')
                      setMsg(null)
                    }}
                  >
                    {t.common.cancel}
                  </Button>
                  <Button type="submit" variant="danger" disabled={!ok} loading={busy}>
                    {confirm}
                  </Button>
                </div>
              </form>
            )}
            {msg && <Alert tone={msg.ok ? 'success' : 'error'}>{msg.text}</Alert>}
          </>
        )
      }
    />
  )
}

function StartOver() {
  const d = useT().settings.data
  const qc = useQueryClient()
  const { user } = useAuth()
  return (
    <Danger
      name="reset"
      title={d.resetTitle}
      sub={d.resetHint}
      start={d.resetShort}
      startLabel={d.resetStart}
      warn={d.resetWarn}
      label={fmt(d.resetConfirmLabel, { word: d.resetWord })}
      expected={d.resetWord}
      confirm={d.resetConfirm}
      variant="secondary"
      onConfirm={async () => {
        try {
          await deleteAllTrades(user!.id)
        } finally {
          // не вышло до конца — список всё равно перечитываем
          void qc.invalidateQueries({ queryKey: ['trades'] })
          void qc.invalidateQueries({ queryKey: ['trade'] })
        }
        return d.resetDone
      }}
    />
  )
}

function DeleteAccount() {
  const d = useT().settings.data
  const navigate = useNavigate()
  const { user } = useAuth()
  const email = user?.email ?? ''
  return (
    <Danger
      name="delete"
      title={d.deleteTitle}
      sub={d.deleteSub}
      start={d.deleteShort}
      startLabel={d.deleteStart}
      warn={d.deleteHint}
      label={fmt(d.deleteConfirmLabel, { email })}
      expected={email}
      confirm={d.deleteConfirm}
      variant="dangerOutline"
      onConfirm={async () => {
        await deleteMyAccount(user!.id)
        navigate('/login', { replace: true })
      }}
    />
  )
}

/** Только телефон: на компьютере «Поддержка», выход и «Админка» — в верхней полосе */
function PhoneBlock() {
  const t = useT()
  const s = t.settings
  const lang = useLang()
  const { signOut } = useAuth()
  const { data: isAdmin } = useIsAdmin()
  return (
    <div data-settings-phone className="md:hidden">
      <Block name="phone" title={t.support.title} hint={s.supportHint}>
        <div className={ROWS}>
          <div data-settings-support className="flex flex-col gap-3">
            <a href={supportUrl(lang)} target="_blank" rel="noopener noreferrer" className={LINK_BUTTON}>
              {t.support.telegram}
            </a>
            {SUPPORT_EMAIL && (
              <a href={`mailto:${SUPPORT_EMAIL}`} data-support-email className="self-center text-sm text-muted underline-offset-2 hover:underline">
                {SUPPORT_EMAIL}
              </a>
            )}
          </div>
          <div className="flex flex-col gap-3">
            <Button variant="secondary" onClick={() => void signOut()}>
              {t.nav.logout}
            </Button>
            {isAdmin && (
              <Link to="/admin" className={LINK_BUTTON}>
                {t.nav.admin}
              </Link>
            )}
          </div>
        </div>
      </Block>
    </div>
  )
}
