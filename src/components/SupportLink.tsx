/**
 * Ссылка «Поддержка» → Telegram-бот (src/lib/links.ts). Значок — бумажный самолётик Telegram, цвет — как у текста рядом.
 * Открывается в новой вкладке / в приложении Telegram.
 */
import { useLang, useT } from '@/i18n'
import { supportUrl } from '@/lib/links'
import { PLANE } from './SupportMenu'

export { PLANE }

export function SupportLink({ className = '' }: { className?: string }) {
  const t = useT()
  const lang = useLang()
  return (
    <a href={supportUrl(lang)} target="_blank" rel="noopener noreferrer" className={`inline-flex items-center gap-1.5 hover:text-text ${className}`}>
      <svg viewBox="0 0 24 24" className="size-4 shrink-0" fill="currentColor" aria-hidden>
        <path d={PLANE} />
      </svg>
      {t.landing.nav.support}
    </a>
  )
}
