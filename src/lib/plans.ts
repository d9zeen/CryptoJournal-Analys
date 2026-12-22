/**
 * Тарифы (сетка ноября 2026; цены и сроки — 30.11.2026, владелец: Pro $12, Pro Plus $19, сроки 1 / 3 / 6 / 12 мес; скидка за срок 0 / 4 / 8 / 12 % — владелец 06.12.2026, было 0 / 5 / 10 / 15 %).
 * Оплата — криптой на кошелёк владельца (0029, features/pay; цена за срок — та же формула в базе plan_price); админ тоже выдаёт тариф (на 1, 3, 6, 12 мес или бессрочно). Те же правила проверяет база (0016):
 * лимит сделок — plan_trade_limit, подключения — connection_plan_ok + plan_connection_limit (add_exchange_connection,
 * connection_active), скриншоты — plan_screenshot_limit, синхронизация на сервере — dispatch_sync (только Pro Plus).
 */
import type { Plan } from '@/types/db'

export type PlanInfo = {
  id: Plan
  /** $ в месяц при оплате помесячно, 0 — бесплатно; за 3 / 6 / 12 мес — со скидкой (periodTotal) */
  price: number
  /** сделок в месяц, null — без лимита */
  tradeLimit: number | null
  /** сколько подключений (бирж и кошельков вместе) */
  connections: number
  /** биржи и кошельки: Bybit по ключу, Hyperliquid по адресу */
  exchanges: boolean
  polymarket: boolean
  /** сделки подтягиваются на сервере каждые 3 часа, даже когда сайт закрыт */
  serverSync: boolean
  /** скриншотов на сделку */
  screenshots: number
}

export const PLANS: PlanInfo[] = [
  { id: 'free', price: 0, tradeLimit: 50, connections: 0, exchanges: false, polymarket: false, serverSync: false, screenshots: 2 },
  { id: 'pro', price: 12, tradeLimit: null, connections: 1, exchanges: true, polymarket: false, serverSync: false, screenshots: 10 },
  { id: 'pro_plus', price: 19, tradeLimit: null, connections: 5, exchanges: true, polymarket: true, serverSync: true, screenshots: 10 },
]

/** Главный тариф — выделяется на странице тарифов и на главной */
export const MAIN_PLAN: Plan = 'pro_plus'

export const planInfo = (plan: Plan | undefined): PlanInfo => PLANS.find((p) => p.id === plan) ?? PLANS[0]

/** Сроки подписки и скидка за срок (владелец 06.12.2026: 3 / 6 / 12 мес — 4 / 8 / 12 %; в базе — plan_price, 0033) */
export const PERIODS = [
  { months: 1, discount: 0 },
  { months: 3, discount: 0.04 },
  { months: 6, discount: 0.08 },
  { months: 12, discount: 0.12 },
] as const
export type Months = (typeof PERIODS)[number]['months']
/** Какой срок выбран, когда человек открыл тарифы: год — самая выгодная цена в месяц */
export const DEFAULT_MONTHS: Months = 12

export const periodDiscount = (months: Months): number => PERIODS.find((x) => x.months === months)?.discount ?? 0

/** Сколько платить за весь срок: цена × месяцы со скидкой, до целого доллара ($12 → 3 мес $35, 6 мес $66, год $127) */
export function periodTotal(p: PlanInfo, months: Months): number {
  return p.price === 0 ? 0 : Math.round(p.price * months * (1 - periodDiscount(months)))
}

/** Цена в месяц при оплате за срок (до цента): $127 за год → $10,58 */
export function periodMonthly(p: PlanInfo, months: Months): number {
  return Math.round((periodTotal(p, months) / months) * 100) / 100
}

/** Сколько экономит оплата за срок против помесячной */
export function periodSaving(p: PlanInfo, months: Months): number {
  return p.price * months - periodTotal(p, months)
}

/** Тип подключения разрешён на тарифе: Polymarket — только Pro Plus, биржи и кошельки — Pro и Pro Plus */
export function connectionTypeOk(exchange: string, plan: Plan | undefined): boolean {
  const p = planInfo(plan)
  return exchange === 'polymarket' ? p.polymarket : p.exchanges
}

/**
 * Можно ли добавить подключение: тип разрешён и не превышен лимит (count — сколько уже подключено, включая те, что на паузе).
 * Админ — без лимита (как в базе).
 */
export function canConnect(exchange: string, plan: Plan | undefined, count = 0, admin = false): boolean {
  if (admin) return true
  return connectionTypeOk(exchange, plan) && count < planInfo(plan).connections
}

/** Почему нельзя подключить: тип не на этом тарифе или лимит числа подключений; null — можно */
export function connectBlock(exchange: string, plan: Plan | undefined, count: number, admin = false): 'type' | 'limit' | null {
  if (admin) return null
  if (!connectionTypeOk(exchange, plan)) return 'type'
  if (count >= planInfo(plan).connections) return 'limit'
  return null
}

/** Самый дешёвый тариф, на котором доступен тип подключения */
export function planFor(exchange: string): Plan {
  return exchange === 'polymarket' ? 'pro_plus' : 'pro'
}

/**
 * Какие подключения работают на тарифе (как connection_ok в базе): тип разрешён и среди первых N по дате подключения.
 * Остальные не удаляются — стоят на паузе («нужен Pro Plus»).
 */
export function activeConnections<T extends { id: string; exchange: string; created_at: string }>(conns: T[], plan: Plan | undefined, admin = false): Set<string> {
  if (admin) return new Set(conns.map((c) => c.id))
  const limit = planInfo(plan).connections
  const ok = conns
    .filter((c) => connectionTypeOk(c.exchange, plan))
    .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))
    .slice(0, limit)
  return new Set(ok.map((c) => c.id))
}

export const isPaid = (plan: Plan | undefined) => plan === 'pro' || plan === 'pro_plus'

const DAY = 86_400_000

/**
 * Срок тарифа для подписей: пробный Pro Plus или оплаченный тариф с датой окончания.
 * soon — пора показать плашку на дашборде: пробный — за 2 дня, обычный — за 3 дня.
 */
export type PlanTerm = { kind: 'trial' | 'paid'; plan: Plan; until: Date; daysLeft: number; soon: boolean }

export function planTerm(
  profile: { plan: Plan; plan_until: string | null; plan_trial?: boolean } | null | undefined,
  effective: Plan | undefined,
  now = Date.now(),
): PlanTerm | null {
  if (!profile || !profile.plan_until || !isPaid(profile.plan) || effective !== profile.plan) return null
  const until = new Date(profile.plan_until)
  const left = until.getTime() - now
  if (left <= 0) return null
  const daysLeft = Math.max(1, Math.ceil(left / DAY))
  const kind = profile.plan_trial ? 'trial' : 'paid'
  return { kind, plan: profile.plan, until, daysLeft, soon: daysLeft <= (kind === 'trial' ? 2 : 3) }
}

/** Остаток Pro → дни Pro Plus по цене в месяц ($12 : $19), до целого дня в пользу человека. Та же формула в базе — upgrade_days (0044) */
export function upgradeDays(until: Date, now = Date.now()): number {
  const left = until.getTime() - now
  return left > 0 ? Math.ceil((left * planInfo('pro').price) / (DAY * planInfo('pro_plus').price)) : 0
}

/**
 * Что станет с оплаченным остатком, если купить тариф to (владелец 22.12.2026: «Засчитывать остаток»):
 * credit — Pro → Pro Plus: остаток пересчитается в days дней; burn — Pro Plus → Pro: остаток пропадёт (предупреждаем до оплаты);
 * null — остатка нет, он пробный или это продление того же тарифа.
 */
export type PlanSwitch = { kind: 'credit'; left: number; days: number } | { kind: 'burn'; left: number }

export function planSwitch(term: PlanTerm | null, to: Plan, now = Date.now()): PlanSwitch | null {
  if (!term || term.kind !== 'paid' || term.plan === to || !isPaid(to)) return null
  return to === 'pro_plus' ? { kind: 'credit', left: term.daysLeft, days: upgradeDays(term.until, now) } : { kind: 'burn', left: term.daysLeft }
}
