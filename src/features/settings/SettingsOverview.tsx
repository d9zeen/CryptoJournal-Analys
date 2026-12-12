/**
 * Первый экран настроек (владелец 28.11.2026, «Обзор + разделы»): сверху «Скрыть суммы» (нужно быстро — перед стримом),
 * ниже плитки разделов, и в каждой — её текущее состояние, а не описание: «Риск 1 % · 50 $», «2FA выключена», «Подключено: 2 из 5».
 * Что требует внимания (2FA выключена, лимит сделок почти исчерпан) — цветом warning. Нажал плитку — раздел (/settings#…).
 */
import type { CSSProperties, ReactNode } from 'react'
import { Link } from 'react-router'
import { fmt, plural, useLang, useT } from '@/i18n'
import { useAuth } from '@/features/auth/AuthProvider'
import { useFactors } from '@/features/auth/mfa'
import { useConnections } from '@/features/connections/api'
import { useList, useProfile, useUsage } from './api'
import { useTheme, useVariant, VARIANTS } from '@/lib/theme'
import { canUsePalette, isPalette } from '@/lib/palette'
import { amountsHidden, setAmountsHidden, useAmountsHidden } from '@/lib/privacy'
import { planInfo, planTerm } from '@/lib/plans'
import { formatDateShort, formatPercent, formatUsd } from '@/lib/format'
import { dailyLossLimitUsd, defaultFeeRatePct, riskPerTradeUsd } from '@/lib/calc/tradingSettings'
import { Switch } from '@/components/ui/Switch'
import { useIsAdmin } from '@/features/admin/api'
import type { SettingsTab } from './SettingsPage'
import { PLANE } from '@/components/SupportLink'
import { SUPPORT_EMAIL, supportUrl } from '@/lib/links'

const EYE_OFF = 'M3 3l18 18M10.6 5.1A9.8 9.8 0 0 1 12 5c5 0 9 4.5 10 7a12.6 12.6 0 0 1-3 4.2M6.6 6.6C4.3 8 2.7 10.2 2 12c1 2.5 5 7 10 7 1.7 0 3.3-.5 4.6-1.3M9.9 9.9a3 3 0 0 0 4.2 4.2'
const EXCHANGE_ICON = 'M4 7h13l-3-3M20 17H7l3 3'

type Tile = {
  key: SettingsTab | 'exchanges'
  icon: string
  title: string
  value: ReactNode
  sub?: ReactNode
  warn?: boolean
}

export function SettingsOverview({ icons }: { icons: Record<SettingsTab, string> }) {
  const t = useT()
  const o = t.settings.overview
  const lang = useLang()
  const theme = useTheme()
  const variant = useVariant(theme)
  const variantN = (VARIANTS[theme] as readonly string[]).indexOf(variant) + 1
  const themeName = theme === 'dark' ? t.settings.appearance.dark : t.settings.appearance.light
  const hidden = useAmountsHidden()
  const { isGuest } = useAuth()
  const { data: profile } = useProfile()
  const { data: usage } = useUsage()
  const { data: factors } = useFactors()
  const { data: conns } = useConnections()
  const { data: isAdmin } = useIsAdmin()
  const { data: setups } = useList('setups')
  const { data: tags } = useList('mistake_tags')
  const { data: emotions } = useList('emotions')
  const palette = isPalette(profile?.palette) && canUsePalette(profile.palette, usage?.plan) ? profile.palette : 'classic'
  const live = (l: { archived: boolean }[] | undefined) => (l ? l.filter((x) => !x.archived).length : null)

  const dot = ' · '
  // Торговля
  const risk = riskPerTradeUsd(profile)
  const limit = dailyLossLimitUsd(profile)
  const rate = defaultFeeRatePct(profile, false)
  const riskValue =
    profile?.risk_per_trade && risk !== null
      ? fmt(o.risk, { value: profile.risk_unit === 'pct' ? formatPercent(profile.risk_per_trade / 100, 2) : formatUsd(risk) }) +
        (profile.risk_unit === 'pct' ? ` (${formatUsd(risk)})` : '')
      : o.noRisk
  const tradingSub = [limit !== null && fmt(o.limitDay, { sum: formatUsd(limit) }), rate !== null && fmt(o.fee, { rate: formatPercent(rate / 100, 4) })].filter(Boolean).join(dot)

  // Тариф
  const term = usage ? planTerm(profile, usage.plan) : null
  const nearLimit = usage?.trade_limit != null && usage.trades_created >= usage.trade_limit * 0.8
  // срок тарифа уже называет тариф («Pro Plus — пробный, осталось 5 дней») — без повтора
  const planValue = !usage
    ? '…'
    : !term
      ? t.plans.names[usage.plan]
      : term.kind === 'trial'
        ? fmt(t.plans.term.trial, { days: plural(term.daysLeft, t.plans.daysN) })
        : fmt(t.plans.term.until, { plan: t.plans.names[term.plan], date: formatDateShort(term.until) })
  const planSub = usage
    ? usage.trade_limit === null
      ? fmt(t.settings.usagePro, { used: usage.trades_created })
      : fmt(t.settings.usageFree, { used: usage.trades_created, limit: usage.trade_limit })
    : undefined

  // Безопасность
  const mfaOn = Boolean(factors?.verified.length)
  // Биржи
  const n = conns?.length ?? 0
  const max = isAdmin ? null : usage ? planInfo(usage.plan).connections : null

  const tiles: Tile[] = [
    {
      key: 'trading',
      icon: icons.trading,
      title: t.settings.tabs.trading,
      value: riskValue,
      sub: tradingSub || o.tradingEmpty,
    },
    { key: 'plan', icon: icons.plan, title: t.settings.tabs.plan, value: planValue, sub: planSub, warn: nearLimit },
    ...(isGuest
      ? []
      : [
          {
            key: 'security' as const,
            icon: icons.security,
            title: t.settings.tabs.security,
            value: factors ? (mfaOn ? o.mfaOn : o.mfaOff) : '…',
            sub: o.securitySub,
            warn: Boolean(factors) && !mfaOn,
          },
        ]),
    {
      key: 'profile',
      icon: icons.profile,
      title: t.settings.tabs.profile,
      value: profile?.timezone ?? '…',
      sub: profile?.starting_balance ? fmt(o.deposit, { sum: formatUsd(profile.starting_balance) }) : o.noDeposit,
    },
    {
      key: 'exchanges',
      icon: EXCHANGE_ICON,
      title: o.exchanges,
      value: n === 0 ? o.exchangesNone : max ? fmt(o.exchangesOf, { n, max }) : fmt(o.exchangesValue, { n }),
      sub: o.exchangesSub,
    },
    {
      key: 'appearance',
      icon: icons.appearance,
      title: t.settings.tabs.appearance,
      // «Светлая» или «Светлая, оттенок 2» (основной оттенок — без номера)
      value: [variantN > 1 ? fmt(t.settings.appearance.variantLabel, { mode: themeName, n: variantN }) : themeName, t.lang.names[lang]].join(dot),
      sub: [t.settings.appearance.palettes[palette], hidden && o.amountsHidden].filter(Boolean).join(dot),
    },
    {
      key: 'lists',
      icon: icons.lists,
      title: t.settings.tabs.lists,
      value:
        live(setups) === null
          ? '…'
          : [plural(live(setups)!, o.setupsN), plural(live(tags) ?? 0, o.tagsN), plural(live(emotions) ?? 0, o.emotionsN)].join(dot),
      sub: o.listsSub,
    },
    { key: 'data', icon: icons.data, title: t.settings.tabs.data, value: o.dataValue, sub: o.dataSub },
  ]

  return (
    <div className="flex flex-col gap-4">
      <section
        data-hide-amounts
        className="flex items-center justify-between gap-4 rounded-lg border border-border bg-surface px-4 py-3.5 sm:px-5"
      >
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <TileIcon d={EYE_OFF} on={hidden} />
          <div className="min-w-0">
            <h2 className="font-medium">{o.hideTitle}</h2>
            <p className="mt-0.5 max-w-[70ch] text-sm text-muted">{o.hideHint}</p>
          </div>
        </div>
        <Switch checked={hidden} onChange={() => setAmountsHidden(!amountsHidden())} label={<span className="sr-only">{o.hideTitle}</span>} />
      </section>

      <nav aria-label={o.label} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {tiles.map((tile, i) => (
          <Link
            key={tile.key}
            to={tile.key === 'exchanges' ? '/import' : { hash: `#${tile.key}` }}
            data-settings-tile={tile.key}
            data-warn={tile.warn || undefined}
            style={{ '--i': i } as CSSProperties}
            className={`rise group flex min-w-0 items-start gap-3 rounded-lg border bg-surface p-3.5 transition-colors hover:border-muted/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:p-4 ${tile.warn ? 'border-warning/60' : 'border-border'}`}
          >
            <TileIcon d={tile.icon} warn={tile.warn} />
            <div className="min-w-0 flex-1">
              <div className="text-xs text-muted">{tile.title}</div>
              <p className={`mt-0.5 font-medium text-pretty ${tile.warn ? 'text-warning' : 'text-text'}`}>{tile.value}</p>
              {tile.sub && <p className="mt-0.5 text-sm text-pretty text-muted">{tile.sub}</p>}
            </div>
            <svg viewBox="0 0 24 24" aria-hidden className="mt-2 size-4 shrink-0 text-muted transition-transform group-hover:translate-x-0.5" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
              <path d="m9 6 6 6-6 6" />
            </svg>
          </Link>
        ))}
      </nav>

      {/* поддержка: Telegram-бот (+ почта, если задана в src/lib/links.ts). На телефоне это единственное место в приложении */}
      <section data-settings-support className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-border bg-surface px-4 py-3.5 sm:px-5">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-border bg-surface-2 text-muted">
            <svg viewBox="0 0 24 24" className="size-4" fill="currentColor" aria-hidden>
              <path d={PLANE} />
            </svg>
          </span>
          <div className="min-w-0">
            <h2 className="font-medium">{o.supportTitle}</h2>
            <p className="mt-0.5 max-w-[70ch] text-sm text-muted">{o.supportHint}</p>
            {SUPPORT_EMAIL && (
              <p className="mt-1 text-sm text-muted">
                {o.supportEmail.split('{email}')[0]}
                <a href={`mailto:${SUPPORT_EMAIL}`} data-support-email className="text-text underline-offset-2 hover:underline">
                  {SUPPORT_EMAIL}
                </a>
              </p>
            )}
          </div>
        </div>
        <a
          href={supportUrl(lang)}
          target="_blank"
          rel="noopener noreferrer"
          className="rounded-lg border border-border bg-surface-2 px-4 py-2 text-sm font-medium text-text transition-colors hover:border-muted/60"
        >
          {o.supportTelegram}
        </a>
      </section>
    </div>
  )
}

function TileIcon({ d, on, warn }: { d: string; on?: boolean; warn?: boolean }) {
  const tone = on ? 'border-primary/50 bg-primary/10 text-primary-ink' : warn ? 'border-warning/50 text-warning' : 'border-border bg-surface-2 text-muted'
  return (
    <span className={`grid size-8 shrink-0 place-items-center rounded-lg border ${tone}`}>
      <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d={d} />
      </svg>
    </span>
  )
}
