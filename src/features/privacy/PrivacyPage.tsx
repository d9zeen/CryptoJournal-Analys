/** «Данные и безопасность» — открывается без входа (ссылки: подвал главной и форма регистрации) */
import { useT } from '@/i18n'
import { DocPage } from '@/features/legal/DocPage'

export function PrivacyPage() {
  const p = useT().privacy
  const sections = [p.sections.stored, p.sections.access, p.sections.keys, p.sections.yours, p.sections.third]
  return <DocPage doc="privacy" title={p.title} intro={p.intro} sections={sections} />
}
