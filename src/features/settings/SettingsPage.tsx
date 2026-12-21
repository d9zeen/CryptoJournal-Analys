import { useRef, type KeyboardEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { useT } from '@/i18n'
import { TradingTab } from './TradingTab'
import { TagsTab } from './TagsTab'
import { LookTab } from './LookTab'
import { AccountTab } from './AccountTab'
import { SubscriptionPanel } from '@/features/plans/SubscriptionPanel'

/** Вкладки настроек — порядок, ключи в адресе (/settings#look) и в словаре settings.tabs; без # — «Торговля» */
export const SETTINGS_TABS = ['trading', 'tags', 'look', 'account'] as const
export type SettingsTab = (typeof SETTINGS_TABS)[number]

/** Старые адреса (до 21.12.2026 разделов было восемь) — ведут туда, где эти настройки теперь */
const OLD: Record<string, SettingsTab> = { profile: 'account', security: 'account', data: 'account', appearance: 'look', lists: 'tags' }

/** Какая вкладка открыта по адресу; #plan — тарифы и оплата, экран внутри «Аккаунта» (карточкам нужна вся ширина) */
export function settingsView(hash: string): { tab: SettingsTab; plan: boolean } {
  const key = hash.replace(/^#/, '')
  if (key === 'plan') return { tab: 'account', plan: true }
  const tab = (SETTINGS_TABS as readonly string[]).includes(key) ? (key as SettingsTab) : (OLD[key] ?? 'trading')
  return { tab, plan: false }
}

/**
 * Настройки (владелец 21.12.2026: «распасуй их… сделай пару вкладок аккуратных»): четыре вкладки капсулой по центру, как в «Разборе»,
 * на каждой — до четырёх блоков в две колонки. От 2200px содержимое крупнее (settings-body в theme.css) — на большом мониторе не мельчит.
 */
export function SettingsPage() {
  const t = useT()
  const { hash } = useLocation()
  const navigate = useNavigate()
  const { tab, plan } = settingsView(hash)
  return (
    <div className="flex flex-col gap-5 lg:gap-8">
      <div className="grid items-center gap-4 lg:grid-cols-[1fr_auto_1fr]">
        <h1 className="text-xl font-semibold lg:text-2xl">{t.settings.title}</h1>
        <SettingsTabs tab={tab} onSelect={(k) => navigate({ hash: `#${k}` }, { replace: true })} />
      </div>
      <div role="tabpanel" id="settings-panel" aria-labelledby={`settings-tab-${tab}`} className="min-w-0">
        {plan ? (
          <div className="flex flex-col gap-4">
            <Link to="#account" replace className="self-start text-sm text-muted transition-colors hover:text-text">
              ← {t.settings.tabs.account}
            </Link>
            <SubscriptionPanel />
          </div>
        ) : (
          <div className="settings-body">
            {tab === 'trading' && <TradingTab />}
            {tab === 'tags' && <TagsTab />}
            {tab === 'look' && <LookTab />}
            {tab === 'account' && <AccountTab />}
          </div>
        )}
      </div>
    </div>
  )
}

function SettingsTabs({ tab, onSelect }: { tab: SettingsTab; onSelect: (k: SettingsTab) => void }) {
  const t = useT()
  const refs = useRef<Partial<Record<SettingsTab, HTMLButtonElement | null>>>({})

  // стрелки переключают вкладки (как у обычных вкладок)
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!dir) return
    e.preventDefault()
    const next = SETTINGS_TABS[(SETTINGS_TABS.indexOf(tab) + dir + SETTINGS_TABS.length) % SETTINGS_TABS.length]
    onSelect(next)
    refs.current[next]?.focus()
  }

  return (
    <div
      role="tablist"
      aria-label={t.settings.tabsLabel}
      onKeyDown={onKeyDown}
      data-shot="settings-tabs"
      className="flex max-w-full justify-self-start overflow-x-auto overflow-y-hidden rounded-full border border-border bg-surface p-1 shadow-sm [scrollbar-width:none] sm:gap-0.5 lg:justify-self-center"
    >
      {SETTINGS_TABS.map((k) => {
        const on = k === tab
        return (
          <button
            key={k}
            ref={(el) => {
              refs.current[k] = el
            }}
            type="button"
            role="tab"
            id={`settings-tab-${k}`}
            aria-selected={on}
            aria-controls="settings-panel"
            tabIndex={on ? 0 : -1}
            onClick={() => onSelect(k)}
            className={`relative shrink-0 rounded-full px-2 py-2 text-xs font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary min-[380px]:px-3 sm:px-6 sm:text-base ${on ? 'bg-surface-2 text-text' : 'text-muted hover:text-text'}`}
          >
            {on && <span className="absolute -top-1 left-1/2 h-1 w-6 -translate-x-1/2 rounded-full bg-primary" aria-hidden />}
            {t.settings.tabs[k]}
          </button>
        )
      })}
    </div>
  )
}
