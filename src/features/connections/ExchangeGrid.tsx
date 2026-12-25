/**
 * «Сначала биржа, потом способ» (страница «Биржи»): сетка карточек бирж — у каждой способы (API / Адрес / Файл) и статус,
 * если она уже подключена. Клик → ExchangePanel: панель справа (на телефоне — лист снизу) именно для этой биржи,
 * сверху переключатель «По API / Файлом». Образцы — 21st.dev integrations-4 (сетка) и settings / sheet (панель).
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useGlare } from '@/lib/motion'
import { formatPnl } from '@/lib/format'
import { useT } from '@/i18n'
import { Button } from '@/components/ui/Button'
import { exchangeName } from '@/lib/exchanges'
import { ExchangeLogo } from '@/components/ExchangeLogo'
import { CONNECTABLE, errorCodeOf, type ConnectableId, type Connection } from './api'
import { AddForm } from './ConnectionsCard'
import { useAuth } from '@/features/auth/AuthProvider'
import { GuestLine } from '@/features/demo/DemoBanner'
import { useReturnFocus } from '@/lib/focus'

type Method = 'api' | 'wallet' | 'file'

/** Биржи на странице и как их можно подключить (названия — имена собственные) */
export const EXCHANGE_CARDS: { id: string; methods: Method[]; mono: string; soon?: boolean; name?: string }[] = [
  { id: 'bybit', methods: ['api', 'file'], mono: 'BY' },
  { id: 'binance', methods: ['api', 'file'], mono: 'BN' },
  { id: 'okx', methods: ['api', 'file'], mono: 'OK' },
  { id: 'bingx', methods: ['api', 'file'], mono: 'BX' },
  { id: 'bitget', methods: ['api', 'file'], mono: 'BG' },
  { id: 'hyperliquid', methods: ['wallet', 'file'], mono: 'HL' },
  { id: 'polymarket', methods: ['wallet'], mono: 'PM' },
  { id: 'evm', methods: ['wallet'], mono: 'EV' },
  { id: 'solana', methods: ['wallet'], mono: 'SO' },
  { id: 'mexc', methods: ['file'], mono: 'MX' },
  { id: 'trading212', methods: ['file'], mono: 'T2' },
  { id: 'lighter', methods: ['wallet', 'file'], mono: 'LT' },
  { id: 'other', methods: ['file'], mono: '…' },
]

const isConnectable = (id: string): id is ConnectableId => CONNECTABLE.some((x) => x.id === id)

/**
 * recent — PnL подключённых бирж по дням за последние 7 дней (старые → новые): у карточки — 7 столбиков.
 * Подсветка под курсором (№3, useSpotlight): обёртка .spot-frame [data-spot] + карточка .spot-card.
 */
export function ExchangeGrid({ conns, onOpen, recent }: { conns: Connection[]; onOpen: (id: string) => void; recent?: Record<string, number[]> }) {
  const t = useT()
  const g = t.connections.grid
  const ref = useRef<HTMLUListElement>(null)
  // фиолетового свечения под курсором здесь нет (владелец, 16.11.2026: «и так переливается») — только тихий блик и наклон
  useGlare(ref) // №4 «Блик и наклон»
  return (
    <ul ref={ref} data-exchanges aria-label={g.title} className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      {EXCHANGE_CARDS.map((ex, i) => {
        const name = ex.name ?? (ex.id === 'other' ? g.other : exchangeName(ex.id, ''))
        const mine = conns.filter((cn) => cn.exchange === ex.id)
        const broken = mine.some((cn) => errorCodeOf(cn.last_error))
        const chips = ex.soon ? [g.soon] : ex.methods.map((m) => g.methods[m])
        const body = (
          <>
            <span className="flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-2">
                <ExchangeLogo id={ex.id} mono={ex.mono} dim={ex.soon} />
                <span className={`truncate font-semibold ${ex.soon ? 'text-muted' : ''}`}>{name}</span>
              </span>
              {mine.length > 0 && <span className={`size-2 shrink-0 rounded-full ${broken ? 'bg-down' : 'bg-up'}`} aria-hidden />}
            </span>
            <span className="flex flex-wrap gap-1">
              {chips.map((chip) => (
                <span key={chip} className="rounded-full bg-surface-2 px-2 py-0.5 text-xs text-muted">
                  {chip}
                </span>
              ))}
            </span>
            <span className="mt-auto flex items-end justify-between gap-2">
              <span className={`text-xs ${mine.length ? (broken ? 'text-loss' : 'text-up') : 'text-muted'}`}>
                {ex.soon ? g.soonHint : mine.length ? (broken ? g.broken : g.connected) : ex.methods[0] === 'file' ? `${g.upload} →` : `${g.connect} →`}
              </span>
              {mine.length > 0 && recent?.[ex.id] && <WeekBars days={recent[ex.id]} label={g.week} />}
            </span>
          </>
        )
        const cls = 'spot-card flex h-full min-h-28 w-full flex-col gap-2 rounded-[calc(0.75rem-1px)] bg-surface p-3 text-left'
        return (
          <li
            key={ex.id}
            data-glare
            className="spot-frame rise relative overflow-hidden rounded-xl transition-[background-color] hover:[--spot-rest:color-mix(in_srgb,var(--color-primary)_35%,var(--color-border))]"
            style={{ '--i': i } as React.CSSProperties}
          >
            <span aria-hidden className="glare-shine" />
            {ex.soon ? (
              // «скоро» — без кнопки: нажимать нечего; серый текст без прозрачности (бледный только логотип — dim), аудит 04.12.2026
              <div data-soon={name} className={cls}>
                {body}
              </div>
            ) : (
              <button type="button" data-exchange={ex.id} onClick={() => onOpen(ex.id)} className={`${cls} focus-visible:outline-2 focus-visible:outline-primary`}>
                {body}
              </button>
            )}
          </li>
        )
      })}
    </ul>
  )
}

/**
 * Панель биржи. exchange = null — общий «+ Подключить» (выбор биржи внутри формы).
 * Вкладка «Файлом»: где взять файл на этой бирже и «Выбрать файл» (дальше — предпросмотр на странице).
 */
export function ExchangePanel({
  exchange,
  count,
  admin,
  onClose,
  onPickFile,
  manage,
}: {
  exchange: string | null
  count: number
  admin: boolean
  onClose: () => void
  onPickFile?: (exchange: string) => void
  /** подключения этой биржи (карточки со статусом, «Обновить», «Отключить») — сверху панели; ниже — подключить ещё */
  manage?: ReactNode
}) {
  const guest = useAuth().isGuest
  const t = useT()
  const c = t.connections
  const g = c.grid
  const ref = useRef<HTMLDialogElement>(null)
  const card = EXCHANGE_CARDS.find((x) => x.id === exchange)
  const methods: Method[] = exchange === null ? ['api'] : (card?.methods ?? [])
  const [tab, setTab] = useState<Method>(methods[0] ?? 'file')
  useReturnFocus(exchange ? `button[data-exchange="${exchange}"]` : undefined)
  useEffect(() => {
    const el = ref.current
    if (el && !el.open) el.showModal()
  }, [])
  const title = exchange === null ? g.pickTitle : exchange === 'other' ? g.other : exchangeName(exchange, '')
  const howTo = t.import.howTo as Record<string, string>

  return (
    <dialog
      ref={ref}
      data-panel={exchange ?? 'picker'}
      aria-labelledby="exchange-panel-title"
      // закрытие вложенного окна («Отключить Bybit?») всплывает в React до панели — закрываемся только от своего
      onClose={(e) => e.target === e.currentTarget && onClose()}
      // клик мимо панели — закрыть по-настоящему (close → onClose), а не снять со страницы
      onClick={(e) => e.target === ref.current && ref.current.close()}
      className="day-sheet mx-0 mt-auto mb-0 max-h-[88dvh] w-full max-w-none rounded-t-2xl border border-border bg-surface p-0 text-text shadow-2xl backdrop:bg-bg/60 md:my-0 md:mr-0 md:ml-auto md:h-dvh md:max-h-none md:w-[560px] md:rounded-none md:rounded-l-2xl"
    >
      {/* вариант B владельца (25.12.2026: «текст очень мелкий, надо вчитываться»): шапка с логотипом и способом, шаги крупно */}
      <div className="flex h-full flex-col overflow-y-auto">
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-border bg-surface px-5 py-4 sm:px-7 sm:py-5">
          <div className="flex min-w-0 items-center gap-3.5">
            {exchange !== null && exchange !== 'other' && <ExchangeLogo id={exchange} className="size-11 shrink-0 rounded-xl sm:size-12" />}
            <div className="min-w-0">
              <h2 id="exchange-panel-title" className="text-xl leading-tight font-semibold sm:text-2xl">
                {title}
              </h2>
              {exchange !== null && <p className="mt-1 text-sm text-muted">{g.sub[tab]}</p>}
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label={c.bridge.close} className="grid size-9 shrink-0 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-text">
            <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" stroke="currentColor" strokeWidth={2.2} aria-hidden>
              <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        <div className="flex flex-1 flex-col gap-5 px-5 pt-5 pb-6 sm:px-7">
        {/* уже подключено: статус, ошибка, срок ключа, «Обновить» и «Отключить» (раньше — отдельные карточки на странице, 17.11.2026) */}
        {manage && (
          <section data-panel-manage className="flex flex-col gap-2">
            <h3 className="text-xs font-semibold tracking-wider text-muted uppercase">{g.connectedTitle}</h3>
            {manage}
            <h3 className="mt-3 text-xs font-semibold tracking-wider text-muted uppercase">{g.addMore}</h3>
          </section>
        )}

        {/* переключатель способов — только если их больше одного */}
        {methods.length > 1 && (
          <div role="tablist" aria-label={g.methodsLabel} className="grid grid-flow-col gap-1 rounded-xl border border-border bg-bg p-1">
            {methods.map((m) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={tab === m}
                onClick={() => setTab(m)}
                className={`rounded-lg px-3 py-2.5 text-[0.9375rem] font-medium transition-colors ${tab === m ? 'bg-surface-2 text-text shadow-sm' : 'text-muted hover:text-text'}`}
              >
                {g.tabs[m]}
              </button>
            ))}
          </div>
        )}

        {tab === 'file' ? (
          <div data-panel-file className="flex flex-col gap-3">
            <p className="text-[0.9375rem] leading-relaxed">{howTo[exchange ?? 'other'] ?? howTo.other}</p>
            <Button
              onClick={() => {
                ref.current?.close()
                onPickFile?.(exchange === 'other' || exchange === null ? '' : exchange)
              }}
            >
              {g.pickFile}
            </Button>
            <p className="text-sm text-muted">{g.fileHint}</p>
          </div>
        ) : guest ? (
          // демо без регистрации: ключи и адреса — только в своём аккаунте (база тоже не пустит — GUEST_FORBIDDEN, 0024)
          <GuestLine text={t.demo.noConnections} />
        ) : (
          <AddForm count={count} admin={admin} initial={exchange !== null && isConnectable(exchange) ? exchange : undefined} onClose={() => ref.current?.close()} />
        )}
        </div>
      </div>
    </dialog>
  )
}

/** 7 столбиков PnL по дням (старые → новые): плюс — --color-up вверх, минус — --color-down; высота — от самого большого дня */
export function WeekBars({ days, label }: { days: number[]; label: string }) {
  const max = Math.max(...days.map(Math.abs), 1)
  const total = days.reduce((a, b) => a + b, 0)
  return (
    <span data-week-bars role="img" aria-label={`${label}: ${formatPnl(total)}`} title={`${label}: ${formatPnl(total)}`} className="flex h-5 shrink-0 items-end gap-0.5">
      {days.map((v, i) => (
        <i
          key={i}
          className={`week-bar w-1.5 rounded-[2px] ${v > 0 ? 'bg-up' : v < 0 ? 'bg-down' : 'bg-border'}`}
          style={{ height: `${v === 0 ? 3 : Math.max(4, (Math.abs(v) / max) * 20)}px`, animationDelay: `${0.4 + i * 0.05}s` }}
        />
      ))}
    </span>
  )
}
