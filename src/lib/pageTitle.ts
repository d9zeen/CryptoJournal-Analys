/**
 * Заголовок вкладки браузера — название страницы на языке сайта (аудит 04.12.2026: всегда было «CryptoHex — trading journal»,
 * десять вкладок дневника не различить). «Сделки · CryptoHex», на главной — «CryptoHex — дневник сделок криптотрейдера».
 */
import type { Dict } from '@/i18n/ru'

export function pageTitle(pathname: string, t: Dict): string {
  const p = pathname.replace(/\/+$/, '') || '/'
  const name = t.app.name
  const page = (label: string) => `${label} · ${name}`
  if (p === '/' || p === '/welcome') return `${name} — ${t.app.tagline}`
  const fixed: Record<string, string> = {
    '/dashboard': t.nav.dashboard,
    '/trades': t.nav.trades,
    '/trades/new': t.tradeForm.titleNew,
    '/calendar': t.nav.calendar,
    '/portfolio': t.nav.portfolio,
    '/analysis': t.nav.analysis,
    '/import': t.nav.import,
    '/plans': t.nav.plans,
    '/settings': t.nav.settings,
    '/admin': t.nav.admin,
    '/login': t.auth.login.title,
    '/register': t.auth.register.title,
    '/confirmed': t.auth.confirmed.title,
    '/reset-password': t.auth.reset.title,
    '/update-password': t.auth.update.title,
    '/privacy': t.privacy.title,
    '/terms': t.legal.terms.title,
    '/refund': t.legal.refund.title,
    '/whats-new': t.whatsNew.title,
    '/demo': t.nav.dashboard,
  }
  if (fixed[p]) return page(fixed[p])
  if (/^\/trades\/[^/]+$/.test(p)) return page(t.tradeForm.titleEdit)
  if (/^\/p\/[^/]+$/.test(p)) return page(t.nav.portfolio)
  return page(t.common.notFound)
}
