import type { Dict } from '@/i18n/ru'

/** Ошибка запроса к базе → понятный текст. */
export function dbErrorMessage(error: unknown, t: Dict): string {
  const msg = error && typeof error === 'object' && 'message' in error ? String((error as { message: unknown }).message) : ''
  const code = error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : ''
  if (msg.includes('FREE_LIMIT_REACHED')) return t.errors.freeLimit
  if (msg.includes('GUEST_TRADE_LIMIT')) return t.errors.guestTradeLimit
  if (msg.includes('CASHFLOW_LIMIT')) return t.errors.cashflowLimit
  if (msg.includes('REPORT_LIMIT')) return t.errors.reportLimit
  if (msg.includes('SCREENSHOT_LIMIT_REACHED')) return t.errors.screenshotLimit
  if (msg.includes('ROW_LIMIT_REACHED')) return t.errors.rowLimit
  if (msg.includes('MFA_REQUIRED')) return t.errors.mfaRequired
  if (msg.includes('PALETTE_NEEDS_PRO')) return t.errors.paletteNeedsPro
  if (msg.includes('PLAN_FEATURE')) return t.errors.planFeature
  if (msg.includes('PAY_DISABLED')) return t.errors.payDisabled
  if (msg.includes('TOO_MANY_INVOICES')) return t.errors.tooManyInvoices
  // гостю демо запрещены подключения, ссылка «поделиться», скриншоты и оплата — текст общий (аудит 04.12.2026: всегда был про оплату)
  if (msg.includes('GUEST_FORBIDDEN')) return t.errors.guestForbidden
  if (code === '23505') return t.errors.duplicate
  // 22003 — число не помещается в базу (лишние нули): повтор не поможет, надо поправить поле (аудит 23.12.2026)
  if (code === '23514' || code === '22003') return t.errors.invalidData
  if (msg.toLowerCase().includes('failed to fetch') || msg.toLowerCase().includes('network')) return t.errors.network
  return t.errors.generic
}
