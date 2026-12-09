/**
 * «Поддержка» с двумя способами связи (владелец 09.12.2026: «добилдим почту и добавим это всё на экранах с поддержкой»):
 * кнопка открывает окошко — Telegram-бот (ответ там же) и почта (написать или скопировать адрес — у кого почта не настроена в браузере,
 * mailto ничего не открывает). Почты нет в src/lib/links.ts — только Telegram.
 * Стоит: шапка главной (variant="text"), верхняя полоса приложения (variant="icon"). Закрывается по Esc, по клику мимо, при переходе.
 * Тот же порядок, что у окошка тарифа (features/plans/PlanMenu).
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useLocation } from 'react-router'
import { useT } from '@/i18n'
import { SUPPORT_EMAIL, SUPPORT_URL } from '@/lib/links'

/** Значок Telegram (заливка currentColor) */
export const PLANE =
  'M21.4 4.2 2.9 11.4c-.9.4-.9 1.6 0 1.9l4.6 1.5 1.8 5.6c.2.7 1.1.9 1.6.4l2.6-2.5 4.7 3.5c.6.4 1.4.1 1.6-.6l3-15.4c.2-.9-.6-1.6-1.4-1.3ZM9.6 14.3l8.4-7.6-6.6 8.6-.3 3.3-1.5-4.3Z'
/** Значок письма (контур) */
const MAIL = 'M4 6h16a1 1 0 011 1v10a1 1 0 01-1 1H4a1 1 0 01-1-1V7a1 1 0 011-1zm0 1l8 6 8-6'
/** @bot из адреса t.me/… — подпись под «Написать в Telegram» */
const BOT = '@' + SUPPORT_URL.replace(/^https?:\/\/t\.me\//, '')

export function SupportMenu({ variant, align = 'right', className = '' }: { variant: 'text' | 'icon'; align?: 'left' | 'right'; className?: string }) {
  const t = useT()
  const s = t.support
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const id = useId()
  const { pathname } = useLocation()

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

  // «Скопировано» гаснет через 2 с
  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 2000)
    return () => window.clearTimeout(timer)
  }, [copied])

  async function copy() {
    try {
      await navigator.clipboard.writeText(SUPPORT_EMAIL)
      setCopied(true)
    } catch {
      // буфер недоступен (старый браузер, запрет) — адрес и так виден целиком, его можно выделить
    }
  }

  const row = 'flex items-center gap-3 rounded-lg px-2.5 py-2 transition-colors hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-primary'
  const tile = 'grid size-8 shrink-0 place-items-center rounded-lg border border-border bg-surface-2 text-muted'

  return (
    <div ref={root} className={`relative ${className}`}>
      <button
        ref={button}
        type="button"
        data-support-menu
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={id}
        aria-label={variant === 'icon' ? s.title : undefined}
        title={variant === 'icon' ? s.title : undefined}
        onClick={() => setOpen((v) => !v)}
        className={
          variant === 'icon'
            ? `rounded-lg p-2 text-muted transition-colors hover:bg-surface-2 hover:text-text ${open ? 'bg-surface-2 text-text' : ''}`
            : `inline-flex items-center gap-1.5 hover:text-text ${open ? 'text-text' : ''}`
        }
      >
        <svg viewBox="0 0 24 24" className={variant === 'icon' ? 'size-5' : 'size-4 shrink-0'} fill="currentColor" aria-hidden>
          <path d={PLANE} />
        </svg>
        {variant === 'text' && s.title}
      </button>

      {open && (
        <div
          id={id}
          role="dialog"
          aria-label={s.title}
          data-support-panel
          className={`rise absolute top-full z-30 mt-2 w-[min(23rem,calc(100vw-2rem))] rounded-xl border border-border bg-surface p-2 text-left whitespace-normal shadow-xl ${align === 'right' ? 'right-0' : 'left-0'}`}
        >
          <div className="px-2.5 pt-1.5 pb-2">
            <div className="font-semibold text-text">{s.title}</div>
            <p className="mt-0.5 text-sm text-muted">{s.hint}</p>
          </div>
          <a href={SUPPORT_URL} target="_blank" rel="noopener noreferrer" data-support-telegram className={row}>
            <span className={tile}>
              <svg viewBox="0 0 24 24" className="size-4" fill="currentColor" aria-hidden>
                <path d={PLANE} />
              </svg>
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-medium text-text">{s.telegram}</span>
              <span className="block text-xs text-pretty text-muted">{BOT} · {s.telegramSub}</span>
            </span>
          </a>
          {SUPPORT_EMAIL && (
            <div className="flex items-center gap-1">
              <a href={`mailto:${SUPPORT_EMAIL}`} data-support-email className={`${row} min-w-0 flex-1`}>
                <span className={tile}>
                  <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <path d={MAIL} />
                  </svg>
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-text">{s.email}</span>
                  <span className="block text-xs break-all text-muted">{SUPPORT_EMAIL}</span>
                </span>
              </a>
              <button
                type="button"
                data-support-copy
                onClick={() => void copy()}
                aria-label={copied ? s.copied : s.copy}
                className="mr-1 shrink-0 rounded-lg px-2.5 py-1.5 text-xs font-medium text-muted transition-colors hover:bg-surface-2 hover:text-text focus-visible:outline-2 focus-visible:outline-primary"
              >
                <span aria-live="polite">{copied ? s.copied : s.copy}</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
