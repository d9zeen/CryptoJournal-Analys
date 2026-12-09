/**
 * Ссылка «Поддержка» → Telegram-бот (src/lib/links.ts). Значок — бумажный самолётик Telegram, цвет — как у текста рядом.
 * Открывается в новой вкладке / в приложении Telegram.
 */
import { useT } from '@/i18n'
import { SUPPORT_URL } from '@/lib/links'
import { PLANE } from './SupportMenu'

export { PLANE }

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
