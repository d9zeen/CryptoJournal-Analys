/**
 * Ссылка «Поддержка» → Telegram-бот (src/lib/links.ts). Значок — бумажный самолётик Telegram, цвет — как у текста рядом.
 * Открывается в новой вкладке / в приложении Telegram.
 */
import { useT } from '@/i18n'
import { SUPPORT_URL } from '@/lib/links'

/** Значок Telegram (заливка currentColor) — здесь, в верхней полосе приложения и в «Настройки → Обзор» */
export const PLANE ='M21.4 4.2 2.9 11.4c-.9.4-.9 1.6 0 1.9l4.6 1.5 1.8 5.6c.2.7 1.1.9 1.6.4l2.6-2.5 4.7 3.5c.6.4 1.4.1 1.6-.6l3-15.4c.2-.9-.6-1.6-1.4-1.3ZM9.6 14.3l8.4-7.6-6.6 8.6-.3 3.3-1.5-4.3Z'

export function SupportLink({ className = '' }: { className?: string }) {
  const t = useT()
  return (
    <a href={SUPPORT_URL} target="_blank" rel="noopener noreferrer" className={`inline-flex items-center gap-1.5 hover:text-text ${className}`}>
      <svg viewBox="0 0 24 24" className="size-4 shrink-0" fill="currentColor" aria-hidden>
        <path d={PLANE} />
      </svg>
      {t.landing.nav.support}
    </a>
  )
}
