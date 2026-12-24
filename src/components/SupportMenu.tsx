/**
 * «Поддержка» (вариант C владельца 09.12.2026: «отдельная надпись "Поддержка", а не самолётик», «без кнопки копировать,
 * чтобы сразу перекидывало на почту и можно было написать»): кнопка-надпись открывает окошко «Чем помочь?» с двумя большими кнопками —
 * Telegram-бот и «Написать письмо». Письмо открывается сразу новым: у вошедшего с почтой Gmail — окно нового письма в Gmail
 * (mailto у многих ничего не открывает — почтовая программа не настроена), у остальных — mailto; тема и id аккаунта уже вписаны.
 * Адрес виден текстом под кнопками — его можно выделить. Почты нет в src/lib/links.ts — только Telegram.
 * Стоит: шапка главной (variant="nav" — как ссылки меню), капсула верхней полосы приложения (variant="tab" — последним пунктом, как вкладка), капсула меню главной с 1024px (variant="capsule").
 * «Сообщить о проблеме» (владелец 23.12.2026, временно) — форма прямо в окошке (ReportForm): только вошедшим, не гостю демо
 * (у гостя нет почты — ответить некуда). Внизу — три последних своих сообщения со статусом (MyReports). Черновик живёт здесь: закрыл окошко — откроется снова на форме с текстом.
 * «Что нового» (23.12.2026) — тонкая строка внизу окошка → /whats-new; вышло новое, а человек страницу ещё не открывал — маленькая точка у надписи «Поддержка» и у строки.
 * Закрывается по Esc, по клику мимо, при переходе. Тот же порядок, что у окошка тарифа (features/plans/PlanMenu).
 */
import { useEffect, useId, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { useAuth } from '@/features/auth/AuthProvider'
import { fmt, useLang, useT } from '@/i18n'
import { ReportForm } from '@/components/ReportForm'
import { MyReports } from '@/components/reports'
import { SUPPORT_EMAIL, supportUrl } from '@/lib/links'
import { NAV_PAD } from '@/layout/navPad'
import { formatDay } from '@/lib/format'
import { useWhatsNewUnseen, WHATS_NEW_LATEST } from '@/lib/whatsNew'

/** Значок Telegram (заливка currentColor) */
export const PLANE =
  'M21.4 4.2 2.9 11.4c-.9.4-.9 1.6 0 1.9l4.6 1.5 1.8 5.6c.2.7 1.1.9 1.6.4l2.6-2.5 4.7 3.5c.6.4 1.4.1 1.6-.6l3-15.4c.2-.9-.6-1.6-1.4-1.3ZM9.6 14.3l8.4-7.6-6.6 8.6-.3 3.3-1.5-4.3Z'
/** Значок письма (контур) */
const MAIL = 'M4 6h16a1 1 0 011 1v10a1 1 0 01-1 1H4a1 1 0 01-1-1V7a1 1 0 011-1zm0 1l8 6 8-6'

/** Значок «проблема»: треугольник с восклицательным знаком (контур) */
const ALERT = 'M12 4.5 3.5 19h17L12 4.5zM12 10v4m0 2.4v.1'

/** Адрес нового письма: Gmail — окно нового письма в Gmail, иначе mailto. Тема и текст уже вписаны. */
export function mailHref(to: string, subject: string, body: string, gmail: boolean): string {
  const q = (v: string) => encodeURIComponent(v)
  const text = body ? `&body=${q(body)}` : ''
  return gmail
    ? `https://mail.google.com/mail/?view=cm&fs=1&to=${q(to)}&su=${q(subject)}${text}`
    : `mailto:${to}?subject=${q(subject)}${text}`
}

export function SupportMenu({ variant, align = 'right', className = '' }: { variant: 'nav' | 'tab' | 'capsule'; align?: 'left' | 'right'; className?: string }) {
  const t = useT()
  const lang = useLang()
  const s = t.support
  const { user, isGuest } = useAuth()
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<'menu' | 'report'>('menu')
  const [draft, setDraft] = useState('')
  /** «Назад» из формы: фокус — на строку «Сообщить о проблеме», а не в никуда */
  const returning = useRef(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const id = useId()
  const { pathname } = useLocation()
  const unseen = useWhatsNewUnseen()

  useEffect(() => setOpen(false), [pathname])

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      button.current?.focus()
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  // гость демо — без почты и без id: его аккаунт удаляется
  const member = user && !isGuest ? user : null
  const gmail = /@(gmail|googlemail)\.com$/i.test(member?.email ?? '')
  const body = member ? `\n\n—\n${s.mailId}: ${member.id}` : ''
  const mail = SUPPORT_EMAIL ? mailHref(SUPPORT_EMAIL, s.mailSubject, body, gmail) : ''

  const big =
    'flex items-center gap-3 rounded-xl border p-3 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'
  const tile = 'grid size-9 shrink-0 place-items-center rounded-lg'

  return (
    <div ref={root} className={`relative ${className}`}>
      <button
        ref={button}
        type="button"
        data-support-menu
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={id}
        aria-describedby={unseen ? `${id}-new` : undefined}
        onClick={() => {
          if (!open) setView(member && draft.trim() ? 'report' : 'menu')
          setOpen(!open)
        }}
        className={
          variant === 'tab'
            ? `flex shrink-0 items-center rounded-full py-1.5 text-sm font-medium whitespace-nowrap transition-colors ${NAV_PAD} ${
                open ? 'bg-surface-2 text-text' : 'text-muted hover:text-text'
              }`
            : variant === 'capsule'
              ? // капсула меню главной (LandingNav): пилюля, как соседние пункты
                `flex items-center rounded-full px-3 py-1.5 font-medium transition-colors duration-300 xl:px-4 ${open ? 'bg-surface-2 text-text' : 'text-muted hover:bg-surface-2/60 hover:text-text'}`
              : `hover:text-text ${open ? 'text-text' : ''}`
        }
      >
        <span className="relative">
          {s.title}
          {unseen && <span data-whats-new-dot className="absolute -top-0.5 -right-2 size-1.5 rounded-full bg-primary" aria-hidden />}
        </span>
      </button>
      {/* «есть новое» — описанием кнопки, а не её текстом: надпись остаётся «Поддержка» */}
      {unseen && (
        <span id={`${id}-new`} hidden>
          {t.whatsNew.unseen}
        </span>
      )}

      {open && (
        <div
          id={id}
          role="dialog"
          aria-label={s.title}
          data-support-panel
          className={`rise absolute top-full z-30 mt-2 grid max-h-[calc(100svh-6rem)] w-[min(20rem,calc(100vw-2rem))] gap-2 overflow-y-auto overscroll-contain rounded-xl border border-border bg-surface p-3 text-left whitespace-normal shadow-xl ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          {view === 'report' && member ? (
            <ReportForm
              email={member.email ?? ''}
              text={draft}
              onText={setDraft}
              onBack={() => {
                returning.current = true
                setView('menu')
              }}
              onClose={() => {
                setOpen(false)
                button.current?.focus()
              }}
            />
          ) : (
            <>
              <div className="px-0.5 pb-1">
                <div className="font-semibold text-text">{s.ask}</div>
                <p className="mt-0.5 text-sm text-pretty text-muted">{s.hint}</p>
              </div>
              <a
                href={supportUrl(lang)}
                target="_blank"
                rel="noopener noreferrer"
                data-support-telegram
                className={`${big} border-primary bg-primary/8 hover:bg-primary/14`}
              >
                <span className={`${tile} bg-primary text-on-primary`}>
                  <svg viewBox="0 0 24 24" className="size-[18px]" fill="currentColor" aria-hidden>
                    <path d={PLANE} />
                  </svg>
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-text">{s.telegram}</span>
                  <span className="block text-xs text-muted">{s.telegramSub}</span>
                </span>
              </a>
              {member && (
                <button
                  ref={(el) => {
                    if (el && returning.current) el.focus()
                    returning.current = false
                  }}
                  type="button"
                  data-support-report
                  onClick={() => setView('report')}
                  className={`${big} border-border bg-bg text-left hover:bg-surface-2`}
                >
                  <span className={`${tile} border border-border bg-surface-2 text-primary-ink`}>
                    <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      <path d={ALERT} />
                    </svg>
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-text">{s.report.open}</span>
                    <span className="block text-xs text-muted">{s.report.openSub}</span>
                  </span>
                </button>
              )}
              {mail && (
                <>
                  <a
                    href={mail}
                    target={gmail ? '_blank' : undefined}
                    rel={gmail ? 'noopener noreferrer' : undefined}
                    data-support-email
                    data-mail={gmail ? 'gmail' : 'mailto'}
                    className={`${big} border-border bg-bg hover:bg-surface-2`}
                  >
                    <span className={`${tile} border border-border bg-surface-2 text-primary-ink`}>
                      <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                        <path d={MAIL} />
                      </svg>
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-text">{s.email}</span>
                      <span className="block text-xs text-muted">{gmail ? s.emailGmail : s.emailSub}</span>
                    </span>
                  </a>
                  <p className="pt-0.5 text-center text-xs text-muted">
                    {s.orAddress}{' '}
                    <span data-support-address className="break-all text-text select-all">
                      {SUPPORT_EMAIL}
                    </span>
                  </p>
                </>
              )}
              {member && <MyReports userId={member.id} />}
              <Link
                to="/whats-new"
                data-support-whats-new
                className="mt-1 flex items-center justify-between gap-3 rounded-lg border-t border-border px-1 pt-2.5 pb-0.5 text-sm hover:text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              >
                <span className="flex items-center gap-2 font-medium text-text">
                  {t.whatsNew.link}
                  {unseen && <span className="size-1.5 rounded-full bg-primary" aria-hidden />}
                </span>
                <span className="text-xs text-muted">{fmt(t.whatsNew.menuSub, { date: formatDay(WHATS_NEW_LATEST) })} →</span>
              </Link>
            </>
          )}
        </div>
      )}
    </div>
  )
}
