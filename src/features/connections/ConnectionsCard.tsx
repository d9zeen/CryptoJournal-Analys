/**
 * Блок «Подключённые биржи» на странице «Биржи»: каждое подключение — карточка со статусом (Работает / Ошибка / На паузе / Синхронизация…),
 * временем обновления, «Обновить» и «Отключить» (с подтверждением). Ниже — бледные карточки бирж «скоро по API».
 * Подключить: Bybit, Binance, OKX, BingX, Bitget (ключ «только чтение»; у OKX и Bitget — ещё кодовая фраза), Hyperliquid / Polymarket / Lighter (адрес).
 * Сделки подтягиваются сами (useAutoSync в AppLayout).
 */
import { intlLocale } from '@/lib/locale'
import { LoadError } from '@/components/LoadError'
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { useTrades } from '@/features/trades/api'
import { useProfile } from '@/features/settings/api'
import { browserTimeZone, zonedParts } from '@/lib/tz'
import { fmt, useT } from '@/i18n'
import type { Dict } from '@/i18n/ru'
import { Button } from '@/components/ui/Button'
import { Alert } from '@/components/ui/Alert'
import { SelectField, TextField } from '@/components/ui/Field'
import { exchangeName } from '@/lib/exchanges'
import { ExchangeLogo } from '@/components/ExchangeLogo'
import { dbErrorMessage } from '@/lib/errors'
import { formatDuration } from '@/lib/format'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { useUsage } from '@/features/settings/api'
import { activeConnections, connectBlock, connectionTypeOk, planFor, planInfo } from '@/lib/plans'
import { useIsAdmin } from '@/features/admin/api'
import { UpgradeLine } from '@/components/UpgradeLine'
import type { Plan } from '@/types/db'
import { PolymarketDemoDialog } from './PolymarketDemoDialog'
import { PasswordInput } from '@/components/PasswordInput'
import { CheckMark } from '@/components/CheckMark'
import { ExchangeGrid, ExchangePanel, WeekBars } from './ExchangeGrid'
import { LinkedOrbit, LinkedOrbitPlaceholder } from './LinkedOrbit'
import { useAuth } from '@/features/auth/AuthProvider'
import { Shimmer } from '@/components/fx/Shimmer'
import { pause } from '@/lib/motion'
import { useQueryClient } from '@tanstack/react-query'
import { refreshPortfolio } from '@/features/portfolio/api'
import {
  CONNECTABLE,
  NEEDS_PASSPHRASE,
  SyncError,
  errorCodeOf,
  shortKey,
  useAddConnection,
  useConnections,
  useDeleteConnection,
  useLoadedUntil,
  useSyncConnection,
  useSyncing,
  type ConnectableId,
  type Connection,
  type SyncResult,
  PORTFOLIO_ONLY,
  walletKey,
  lighterAccounts,
  type LighterAccount,
} from './api'

/** Ошибка подключения / синхронизации → текст */
export function connectionError(e: unknown, t: Dict): string {
  const c = t.connections.errors as Record<string, string>
  if (e instanceof SyncError) return c[e.code] ?? c.UNKNOWN
  const msg = e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : ''
  for (const code of [
    'BAD_WALLET',
    'LIGHTER_TOKEN',
    'BAD_API_KEY',
    'PASSPHRASE_REQUIRED',
    'CONNECTION_LIMIT_REACHED',
    'TOO_MANY_CONNECTIONS',
    'CONNECTION_EXISTS',
    'EXCHANGE_NOT_SUPPORTED',
    'PLAN_REQUIRED',
  ])
    if (msg.includes(code)) return c[code]
  return dbErrorMessage(e, t)
}

/** Блок «Биржи»: подключённые (кривая со строками бирж, кошельки, строки проблем; управление — в панели биржи) и сетка всех бирж; onPickFile — «Файлом» из панели биржи (выбор файла на странице) */
export function ConnectionsCard({ onPickFile }: { onPickFile?: (exchange: string) => void } = {}) {
  const t = useT()
  const c = t.connections
  const connsQuery = useConnections()
  const { data: conns = [], isLoading } = connsQuery
  const { data: usage } = useUsage()
  const { data: isAdmin } = useIsAdmin()
  const plan = usage?.plan
  const admin = Boolean(isAdmin)
  const pro = planInfo(plan).serverSync // Pro Plus: синхронизация на сервере каждые 3 часа
  const guest = useAuth().isGuest // демо-счёт: подключений нет, мозг — из демо-сделок
  // работают только подключения в пределах тарифа; остальные (Polymarket на Pro, сверх лимита) — на паузе, не удаляются
  const active = activeConnections(conns, plan, admin)
  // открытая панель: id биржи из сетки или 'picker' — общий «+ Подключить»
  const [panel, setPanel] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null)
  const now = useNow()
  const recent = useRecentPnl(conns.length > 0)

  const onSynced = (r: SyncResult) =>
    setNotice({
      tone: 'success',
      text: [
        r.inserted ? fmt(c.syncedNew, { n: r.inserted }) : c.syncedNothing,
        r.overLimit ? fmt(c.syncedOverLimit, { n: r.overLimit }) : '',
        r.until !== undefined ? fmt(c.loadedUntil, { date: dateWithYear().format(new Date(r.until)) }) : '',
        r.skipped?.length ? fmt(c.syncedSkipped, { pairs: r.skipped.join(', ') }) : '',
      ]
        .filter(Boolean)
        .join(' '),
    })

  // «Обновить» в шапке — все работающие подключения разом (раньше — кнопка на каждой карточке)
  const syncer = useSyncConnection()
  const [syncingAll, setSyncingAll] = useState(false)
  const activeConns = conns.filter((cn) => active.has(cn.id))
  async function refreshAll() {
    setSyncingAll(true)
    const res = await Promise.allSettled(activeConns.map((cn) => syncer.mutateAsync(cn)))
    setSyncingAll(false)
    const failed = res.find((r): r is PromiseRejectedResult => r.status === 'rejected')
    const done = res.filter((r): r is PromiseFulfilledResult<SyncResult> => r.status === 'fulfilled').map((r) => r.value)
    if (failed && !done.length) return setNotice({ tone: 'error', text: connectionError(failed.reason, t) })
    onSynced({
      found: done.reduce((s, r) => s + r.found, 0),
      inserted: done.reduce((s, r) => s + r.inserted, 0),
      overLimit: done.reduce((s, r) => s + r.overLimit, 0),
      until: done.find((r) => r.until !== undefined)?.until,
      skipped: done.flatMap((r) => r.skipped ?? []),
    })
  }
  // что нужно увидеть без нажатий: ключ не работает, ключ скоро истечёт / истёк — строкой под блоком, по нажатию — панель биржи
  const issues = conns
    .map((cn) => ({ conn: cn, issue: active.has(cn.id) ? connIssue(cn, now, t) : null }))
    .filter((x): x is { conn: Connection; issue: Issue } => x.issue !== null)
  // панель биржи, которая уже подключена: сверху её подключения (статус, «Обновить», «Отключить»)
  const panelConns = panel && panel !== 'picker' ? conns.filter((cn) => cn.exchange === panel) : []

  return (
    <section aria-labelledby="connections-title" className="flex flex-col gap-3">
      {/* на 320px кнопки «Обновить» и «+ Подключить» уходят под заголовок, а не за край (аудит 04.12.2026) */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-[1_1_12rem]">
          <h2 id="connections-title" className="font-semibold">
            {c.title}
          </h2>
          <p className="mt-0.5 text-xs text-muted">{pro ? c.hintPro : c.hintFree}</p>
        </div>
        <div className="flex shrink-0 gap-2">
          {activeConns.length > 0 && (
            <Button variant="ghost" data-sync-all className="!px-3 !py-1.5 text-xs whitespace-nowrap" loading={syncingAll} onClick={refreshAll}>
              {c.sync}
            </Button>
          )}
          <Button variant="secondary" className="!px-3 !py-1.5 text-xs whitespace-nowrap" onClick={() => setPanel('picker')}>
            {c.add}
          </Button>
        </div>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      {panel && (
        <ExchangePanel
          exchange={panel === 'picker' ? null : panel}
          count={conns.length}
          admin={admin}
          onClose={() => setPanel(null)}
          onPickFile={onPickFile}
          manage={
            panelConns.length > 0 ? (
              <ul className="flex flex-col gap-3">
                {panelConns.map((conn) => (
                  <ConnectionTile
                    key={conn.id}
                    conn={conn}
                    pro={pro}
                    paused={!active.has(conn.id)}
                    plan={plan}
                    now={now}
                    days={recent?.[conn.exchange]}
                    onSynced={onSynced}
                    onError={(text) => setNotice({ tone: 'error', text })}
                  />
                ))}
              </ul>
            ) : undefined
          }
        />
      )}

      {isLoading ? (
        <LinkedOrbitPlaceholder />
      ) : connsQuery.isError && !connsQuery.data ? (
        // подключения не загрузились — не предлагаем «подключить биржу», будто их нет
        <LoadError queries={[connsQuery]} />
      ) : conns.length === 0 && guest ? (
        // демо-счёт: подключать биржи гостю нельзя, но мозг из демо-сделок — показываем (владелец 01.12.2026: «на демо нету нашего мозга»)
        <LinkedOrbit mode="demo" conns={conns} pro={pro} onAdd={() => setPanel('picker')} onOpen={setPanel} onRefresh={() => void refreshAll()} refreshing={syncingAll} />
      ) : conns.length === 0 ? (
        // подключений нет (владелец 03.12.2026: «мозг у всех»): мозг из своих сделок (файлом / вручную) или пример на выдуманных;
        // на Basic вместо кнопки — строка про тариф
        <LinkedOrbit
          mode="none"
          conns={conns}
          pro={pro}
          onAdd={() => setPanel('picker')}
          onOpen={setPanel}
          onRefresh={() => void refreshAll()}
          refreshing={syncingAll}
          cta={
            usage && !admin && planInfo(plan).connections === 0 ? (
              <UpgradeLine text={t.plans.upgrade.connectionsFree} />
            ) : (
              <Button className="self-center md:self-start" onClick={() => setPanel('picker')}>
                {c.linked.connectCta}
              </Button>
            )
          }
        />
      ) : (
        <>
        {/* подключения есть — та же «Орбита» (владелец 19.11.2026 вместо «Сделки собирают кривую»): подключённые чуть подсвечены;
            списка подключений справа нет (владелец 20.11.2026) — биржа открывается карточкой в сетке ниже */}
        <LinkedOrbit conns={conns} pro={pro} onAdd={() => setPanel('picker')} onOpen={setPanel} onRefresh={() => void refreshAll()} refreshing={syncingAll} />
        {/* ключ не работает / скоро истечёт — видно сразу, без нажатий */}
        {issues.length > 0 && (
          <ul className="flex flex-col gap-1.5">
            {issues.map(({ conn, issue }) => (
              <li key={conn.id}>
                <button
                  type="button"
                  data-issue={conn.exchange}
                  onClick={() => setPanel(conn.exchange)}
                  className="flex w-full items-center gap-2.5 rounded-lg border border-border bg-surface px-3 py-2 text-left text-sm hover:bg-surface-2"
                >
                  <ExchangeLogo id={conn.exchange} className="size-6 rounded-md" />
                  <span className={issue.tone}>
                    <b className="font-semibold">{exchangeName(conn.exchange, t.exchange.other)}</b>: {issue.text}
                  </span>
                  <span className="ml-auto shrink-0 text-xs text-muted">{c.issueOpen} →</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        </>
      )}

      {/* «Сначала биржа, потом способ»: все биржи карточками; клик — панель этой биржи (API / адрес / файл) */}
      <h3 className="mt-2 text-sm font-semibold">{c.grid.title}</h3>
      <ExchangeGrid conns={conns} onOpen={setPanel} recent={recent} />
    </section>
  )
}

/**
 * PnL по биржам за последние 7 дней (по дате закрытия, в часовом поясе пользователя): { bybit: [d-6 … сегодня] }.
 * Для столбиков на карточках подключённых бирж; грузим, только если что-то подключено.
 */
function useRecentPnl(enabled: boolean): Record<string, number[]> | undefined {
  const { data: profile } = useProfile()
  const tz = profile?.timezone || browserTimeZone()
  // начало окна считаем один раз — ключ запроса не меняется при каждой перерисовке
  const [range] = useState(() => {
    const d = new Date()
    d.setHours(0, 0, 0, 0)
    d.setDate(d.getDate() - 7)
    return { from: d.toISOString(), to: null }
  })
  const { data: trades } = useTrades(range, enabled)
  return useMemo(() => {
    if (!trades) return undefined
    const days = Array.from({ length: 7 }, (_, i) => zonedParts(new Date(Date.now() - (6 - i) * 86_400_000).toISOString(), tz).date)
    const out: Record<string, number[]> = {}
    for (const tr of trades) {
      if (!tr.exit_at || tr.pnl === null) continue
      const k = days.indexOf(zonedParts(tr.exit_at, tz).date)
      if (k < 0) continue
      ;(out[tr.exchange] ??= Array(7).fill(0))[k] += Number(tr.pnl)
    }
    return out
  }, [trades, tz])
}

/** Текущее время, обновляется раз в минуту — для «обновлено 20 мин назад» */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(id)
  }, [])
  return now
}

/** Почему нельзя подключить — одна строка с предложением тарифа */
function upgradeText(t: Dict, block: 'type' | 'limit', exchange: string, plan: Plan | undefined): string {
  const u = t.plans.upgrade
  if (block === 'type') return exchange === 'polymarket' && plan === 'pro' ? u.polymarket : planInfo(plan).connections === 0 ? u.connectionsFree : u.polymarket
  return plan === 'pro_plus' ? u.connectionsMax : u.connectionsPro
}

/** Подключение на паузе: какой тариф нужен (Basic → тариф для этого типа, Pro → Pro Plus; на Pro Plus — сверх 5) */
function pausedText(t: Dict, exchange: string, plan: Plan | undefined): string {
  if (plan === 'pro_plus') return t.connections.pausedMax
  const need: Plan = plan === 'pro' ? 'pro_plus' : planFor(exchange)
  return fmt(t.connections.paused, { plan: t.plans.names[need] })
}

const DAY_MS = 86_400_000

type Issue = { tone: string; text: string }
/** что с подключением не так и видно без нажатий: ключ не работает (текст ошибки), ключ Bybit истёк / истекает за 14 дней */
function connIssue(conn: Connection, now: number, t: Dict): Issue | null {
  const c = t.connections
  const code = errorCodeOf(conn.last_error)
  if (code) return { tone: 'text-loss', text: (c.errors as Record<string, string>)[code] ?? c.errors.UNKNOWN }
  const exp = conn.key_expires_at ? Date.parse(conn.key_expires_at) : null
  if (exp === null) return null
  if (exp < now) return { tone: 'text-loss', text: c.keyExpired }
  if (exp - now < 14 * DAY_MS) return { tone: 'text-warning', text: fmt(c.keyExpiresSoon, { date: dateOnly().format(new Date(exp)) }) }
  return null
}
/** сервер Pro Plus синхронизирует раз в 3 часа */
const SERVER_EVERY_MS = 3 * 3_600_000
const dateWithYear = () => new Intl.DateTimeFormat(intlLocale(), { day: 'numeric', month: 'long', year: 'numeric' })
const dateOnly = () => new Intl.DateTimeFormat(intlLocale(), { day: 'numeric', month: 'long' })

type Status = 'ok' | 'error' | 'paused' | 'syncing' | 'waiting'
const PILL: Record<Status, string> = {
  ok: 'bg-up/12 text-up',
  error: 'bg-down/12 text-down',
  paused: 'bg-surface-2 text-muted',
  syncing: 'bg-primary/12 text-primary-ink',
  waiting: 'bg-surface-2 text-muted',
}
const DOT: Record<Status, string> = { ok: 'bg-up', error: 'bg-down', paused: 'bg-muted', syncing: 'bg-primary', waiting: 'bg-muted' }

function ConnectionTile({
  conn,
  pro,
  paused,
  plan,
  now,
  days,
  onSynced,
  onError,
}: {
  conn: Connection
  pro: boolean
  /** не по тарифу — синхронизация не идёт («нужен Pro Plus»), подключение не удаляется */
  paused: boolean
  plan: Plan | undefined
  now: number
  /** PnL биржи по дням за 7 дней — столбики справа */
  days?: number[]
  onSynced: (r: SyncResult) => void
  onError: (text: string) => void
}) {
  const t = useT()
  const c = t.connections
  const sync = useSyncConnection()
  const del = useDeleteConnection()
  const syncing = useSyncing(conn.id) || sync.isPending
  const until = useLoadedUntil(conn.id)
  const [confirming, setConfirming] = useState(false)
  const code = errorCodeOf(conn.last_error)
  const errText = code ? ((c.errors as Record<string, string>)[code] ?? c.errors.UNKNOWN) : null
  // что ответила биржа (после « | ») — мелко под подсказкой
  const errDetail = conn.last_error?.split(' | ').slice(1).join(' | ').trim() || null
  const status: Status = syncing ? 'syncing' : paused ? 'paused' : errText ? 'error' : conn.last_sync_at ? 'ok' : 'waiting'
  const name = exchangeName(conn.exchange, t.exchange.other)
  // ключ Bybit без привязки к IP живёт 90 дней — предупреждаем за 14
  const expiresMs = conn.key_expires_at ? Date.parse(conn.key_expires_at) : null
  const expiry =
    expiresMs === null
      ? null
      : expiresMs < now
        ? { tone: 'text-loss', text: c.keyExpired }
        : expiresMs - now < 14 * DAY_MS
          ? { tone: 'text-warning', text: fmt(c.keyExpiresSoon, { date: dateOnly().format(new Date(expiresMs)) }) }
          : null
  const synced = conn.last_sync_at ? Date.parse(conn.last_sync_at) : null
  const ago = synced === null ? null : now - synced
  const next = synced === null ? null : synced + SERVER_EVERY_MS - now

  return (
    // №2 «Луч по рамке»: пока идёт синхронизация, по краю карточки бежит свет. Вариант B (25.12.2026): статус, ключ и время одной строкой, крупно
    <li data-conn={conn.exchange} data-status={status} className="flex flex-col gap-2.5">
      <div data-conn-row className={`relative flex items-center gap-4 rounded-2xl border border-border bg-surface-2 px-4 py-3.5 sm:px-5 sm:py-4 ${syncing ? 'beam-run' : ''}`} style={syncing ? { ['--beam-fill' as string]: 'var(--color-surface-2)' } : undefined}>
        <span data-pill className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium ${PILL[status]}`}>
          <span className={`size-2 rounded-full ${DOT[status]}`} aria-hidden />
          {c.status[status]}
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[0.9375rem] font-semibold">
            {conn.label ?? <span className="num">{shortKey(conn.api_key)}</span>}
          </div>
          <p className="mt-0.5 text-sm text-muted">
            {syncing ? <Shimmer>{c.searching}</Shimmer> : ago === null ? c.neverSynced : ago < 60_000 ? c.updatedNow : fmt(c.updatedAgo, { ago: formatDuration(ago) })}
            {/* Pro Plus: сервер подтянет сам — примерно через 3 ч после прошлой синхронизации */}
            {!syncing && pro && status === 'ok' && next !== null && (
              <span> · {next > 60_000 ? fmt(c.nextIn, { in: formatDuration(next) }) : c.nextSoon}</span>
            )}
          </p>
        </div>
        {days && <WeekBars days={days} label={t.connections.grid.week} />}
      </div>

      {status === 'error' && (
        <div className="rounded-xl bg-down/8 px-4 py-3 text-[0.9375rem]">
          <p className="text-loss">{errText}</p>
          {errDetail && <p className="num mt-1 text-sm break-words text-muted">{fmt(code === 'PARTIAL' ? c.skippedPairs : c.errorDetail, { text: errDetail })}</p>}
        </div>
      )}
      {paused && <UpgradeLine text={pausedText(t, conn.exchange, plan)} />}
      {expiry && !errText && <p className={`text-sm ${expiry.tone}`}>{expiry.text}</p>}
      {until !== null && (
        <p data-loaded-until className="text-sm text-muted">
          {fmt(c.loadedUntil, { date: dateWithYear().format(new Date(until)) })}
        </p>
      )}

      <div className="flex gap-2">
        <Button
          variant="secondary"
          className="flex-1"
          loading={syncing}
          disabled={paused}
          onClick={() => sync.mutate(conn, { onSuccess: onSynced, onError: (e) => onError(connectionError(e, t)) })}
        >
          {c.sync}
        </Button>
        <Button variant="ghost" disabled={del.isPending} onClick={() => setConfirming(true)}>
          {c.remove}
        </Button>
      </div>

      <ConfirmDialog
        open={confirming}
        title={fmt(c.removeTitle, { name })}
        confirm={c.remove}
        cancel={t.common.cancel}
        loading={del.isPending}
        onClose={() => setConfirming(false)}
        onConfirm={() =>
          del.mutate(conn.id, {
            onSuccess: () => setConfirming(false),
            onError: (e) => {
              setConfirming(false)
              onError(connectionError(e, t))
            },
          })
        }
      >
        {c.removeConfirm}
      </ConfirmDialog>
    </li>
  )
}

type Stage = 'form' | 'saving' | 'added' | 'checked' | 'syncing' | 'done' | 'syncError'

/**
 * Форма подключения. После «Подключить» на её месте — анимация C «Мост» (Bridge): биржа → дневник, шаги отмечаются по-настоящему:
 * ключ сохранён → права проверены у биржи (только чтение) → первая синхронизация (число новых сделок).
 * initial — биржа из карточки (тогда выбора биржи нет); без него — выбор, по умолчанию первое доступное на тарифе.
 */
export function AddForm({ count, admin, initial, onClose }: { count: number; admin: boolean; initial?: ConnectableId; onClose: () => void }) {
  const t = useT()
  const c = t.connections
  const add = useAddConnection()
  const sync = useSyncConnection()
  const qc = useQueryClient()
  const { data: usage } = useUsage()
  const plan = usage?.plan
  // по умолчанию — первое подключение, доступное на тарифе
  const [exchange, setExchange] = useState<ConnectableId>(() => initial ?? CONNECTABLE.find((x) => admin || connectionTypeOk(x.id, plan))?.id ?? 'bybit')
  const block = connectBlock(exchange, plan, count, admin)
  const allowed = block === null
  const [apiKey, setApiKey] = useState('')
  const [secret, setSecret] = useState('')
  const [accounts, setAccounts] = useState<LighterAccount[]>([])
  const [selected, setSelected] = useState('')
  const [finding, setFinding] = useState(false)
  const lighter = exchange === 'lighter'

  function changeKey(value: string) {
    setApiKey(value)
    setAccounts([])
    setSelected('')
    setSecret('')
    setPassphrase('')
    setError(null)
  }
  const [passphrase, setPassphrase] = useState('')
  const [label, setLabel] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [demo, setDemo] = useState(false)
  const [stage, setStage] = useState<Stage>('form')
  const [inserted, setInserted] = useState(0)
  const [until, setUntil] = useState<number | null>(null)
  const [skipped, setSkipped] = useState<string[]>([])
  const [syncError, setSyncError] = useState<string | null>(null)
  const kind = CONNECTABLE.find((x) => x.id === exchange)!.kind
  const needsPassphrase = NEEDS_PASSPHRASE.has(exchange)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (finding || !allowed) return
    if (lighter && !selected) {
      setFinding(true)
      try {
        const list = await lighterAccounts(apiKey)
        setAccounts(list)
        setSelected(String(list[0].index))
      } catch (err) {
        setError(connectionError(err, t))
      } finally {
        setFinding(false)
      }
      return
    }
    const key = lighter ? walletKey(exchange, apiKey) + ':' + selected : apiKey
    const name = label.trim() || (lighter ? '#' + selected : '')
    setStage('saving')
    let id: string
    try {
      id = await add.mutateAsync({
        exchange,
        apiKey: key,
        secret: kind === 'cex' || lighter ? secret : undefined,
        passphrase: needsPassphrase ? passphrase : undefined,
        label: name,
        onStage: (st) => setStage(st),
      })
    } catch (err) {
      setStage('form')
      setError(connectionError(err, t))
      return
    } finally {
      add.reset()
    }
    setSecret('')
    setPassphrase('')
    await pause(350)
    setStage('syncing')
    // кошелёк (EVM / Solana): сделок нет — сразу монеты в «Портфель»
    if (PORTFOLIO_ONLY.has(exchange)) {
      const conn = { id, exchange, label: label.trim() || null, api_key: walletKey(exchange, apiKey), last_sync_at: null, cursor_at: null, last_error: null, key_expires_at: null, created_at: '' }
      const r = await refreshPortfolio([conn])
      void qc.invalidateQueries({ queryKey: ['holdings'] })
      void qc.invalidateQueries({ queryKey: ['portfolio_snapshots'] })
      if (r.failed.length) {
        setSyncError(t.connections.errors.EXCHANGE_DOWN)
        setStage('syncError')
      } else {
        setInserted(r.coins)
        setStage('done')
      }
      return
    }
    // первая синхронизация; панель можно закрыть — загрузка продолжится (окошко в углу)
    try {
      const r = await sync.mutateAsync({
        id,
        exchange,
        label: name || null,
        api_key: kind === 'wallet' ? walletKey(exchange, key) : apiKey.trim(),
        last_sync_at: null,
        cursor_at: null,
        last_error: null,
        key_expires_at: null,
        created_at: '',
      })
      setInserted(r.inserted)
      setUntil(r.until ?? null)
      setSkipped(r.skipped ?? [])
      setStage('done')
    } catch (err) {
      setSyncError(connectionError(err, t))
      setStage('syncError')
    }
  }

  if (stage !== 'form')
    return <Bridge exchange={exchange} kind={kind} stage={stage} inserted={inserted} until={until} skipped={skipped} syncError={syncError} onClose={onClose} />

  return (
    <form onSubmit={(e) => void submit(e)} className="connect-form flex flex-col gap-4">
      {!initial && (
        <SelectField label={c.exchange} value={exchange} disabled={finding} onChange={(e) => {
          changeKey('')
          setExchange(e.target.value as ConnectableId)
        }}>
          {CONNECTABLE.map((x) => (
            <option key={x.id} value={x.id}>
              {exchangeName(x.id, '')} · {c.kind[x.kind]}
              {admin || connectionTypeOk(x.id, plan) ? '' : ` · ${t.plans.names[planFor(x.id)]}`}
            </option>
          ))}
        </SelectField>
      )}

      <h3 className="text-base font-semibold">{c.howTitle}</h3>
      <HowSteps steps={(c.how as Record<string, readonly HowStep[]>)[exchange]} />

      {exchange === 'polymarket' && (
        <>
          <Button type="button" variant="secondary" className="!py-2 text-xs" onClick={() => setDemo(true)}>
            {c.demo.open}
          </Button>
          <PolymarketDemoDialog open={demo} onClose={() => setDemo(false)} />
        </>
      )}

      {!allowed ? (
        <UpgradeLine text={upgradeText(t, block!, exchange, plan)} />
      ) : (
        <>
          {kind === 'cex' && <SafeNote text={c.safeNote} />}
          <StepHead n={(c.how as Record<string, readonly HowStep[]>)[exchange].length + 1} title={kind === 'cex' ? c.pasteKey : c.pasteWallet} />
          <div className="connect-fields -mt-1 flex flex-col gap-4 sm:pl-[46px]">
          {kind === 'cex' ? (
            <>
              <TextField label={c.apiKey} value={apiKey} onChange={(e) => setApiKey(e.target.value)} autoComplete="off" spellCheck={false} required />
              <PasswordInput
                label={c.secret}
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
                autoComplete="new-password"
                required
                hint={c.secretHint}
              />
              {needsPassphrase && (
                <PasswordInput
                  label={c.passphrase}
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                  autoComplete="new-password"
                  required
                  hint={c.passphraseHint}
                />
              )}
            </>
          ) : (
            <TextField
              label={c.wallet}
              value={apiKey}
              onChange={(e) => changeKey(e.target.value)}
              disabled={finding}
              placeholder={exchange === 'solana' ? 'Ab3…' : '0x…'}
              autoComplete="off"
              spellCheck={false}
              required
              hint={exchange === 'polymarket' ? c.walletHintPolymarket : exchange === 'evm' ? c.walletHintEvm : exchange === 'solana' ? c.walletHintSolana : c.walletHint}
            />
          )}
          {lighter && selected && (
            <>
              <SelectField label={c.lighterAccount} value={selected} onChange={(e) => {
                setSelected(e.target.value)
                setSecret('')
                setError(null)
              }}>
                {accounts.map((a) => (
                  <option key={a.index} value={a.index}>{a.main ? c.lighterMain : c.lighterSub} #{a.index}</option>
                ))}
              </SelectField>
              <details className="text-xs text-muted">
                <summary className="cursor-pointer text-text">{c.lighterToken}</summary>
                <a className="my-2 block underline" href="https://app.lighter.xyz/read-only-tokens/" target="_blank" rel="noreferrer">
                  {c.lighterTokenLink}
                </a>
                <PasswordInput label={c.lighterTokenLabel} value={secret} onChange={(e) => setSecret(e.target.value)}
                  autoComplete="new-password" hint={c.lighterTokenHint} />
              </details>
            </>
          )}
          <TextField label={c.label} value={label} onChange={(e) => setLabel(e.target.value)} maxLength={60} placeholder={c.labelPlaceholder} />
          </div>
        </>
      )}

      {error && <Alert tone="error">{error}</Alert>}
      {/* полоса кнопок прилипает к низу панели — «Подключить» видно, пока читаешь шаги */}
      <div className="sticky bottom-0 -mx-5 mt-2 -mb-6 flex justify-end gap-2 border-t border-border bg-surface px-5 py-4 sm:-mx-7 sm:px-7">
        <Button type="button" variant="ghost" onClick={onClose}>
          {t.common.cancel}
        </Button>
        <Button type="submit" disabled={!allowed || finding}>
          {lighter && !selected ? c.lighterFind : c.connect}
        </Button>
      </div>
    </form>
  )
}

type HowStep = { t: string; d: string }

/** «…» / “…” в тексте шага — названия кнопок биржи: плашкой, чтобы глаз сразу находил, куда нажать */
function withChips(text: string): ReactNode[] {
  return text.split(/([«“][^»”]+[»”])/).map((part, i) =>
    /^[«“]/.test(part) ? (
      <span key={i} className="mx-px inline-block rounded-md border border-border bg-surface-2 px-1.5 leading-snug font-medium whitespace-nowrap text-text">
        {part.slice(1, -1)}
      </span>
    ) : (
      part
    ),
  )
}

function StepHead({ n, title }: { n: number; title: string }) {
  return (
    <div className="flex items-center gap-3.5">
      <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full border-2 border-primary bg-surface text-sm font-semibold text-primary-ink">
        {n}
      </span>
      <span className="text-base font-semibold">{title}</span>
    </div>
  )
}

/** Шаги «как подключить» (вариант B владельца, 25.12.2026): номер в кружке, линия между шагами, заголовок и пояснение для новичка */
function HowSteps({ steps }: { steps: readonly HowStep[] }) {
  return (
    <ol data-how-steps className="flex flex-col">
      {steps.map((s, i) => (
        <li key={s.t} className="relative flex gap-3.5 pb-5">
          {/* линия к следующему шагу (и к полям ключа — они последний шаг) */}
          <span aria-hidden className="absolute top-9 bottom-1 left-[15px] w-0.5 rounded-full bg-border" />
          <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full border-2 border-primary bg-surface text-sm font-semibold text-primary-ink">
            {i + 1}
          </span>
          <div className="min-w-0 pt-1">
            <p className="text-base leading-snug font-semibold">{s.t}</p>
            <p className="mt-1.5 text-[0.9375rem] leading-relaxed text-muted">{withChips(s.d)}</p>
          </div>
        </li>
      ))}
    </ol>
  )
}

/** Плашка со щитом: ключ «только чтение» — деньги в безопасности (главный страх при подключении) */
function SafeNote({ text }: { text: string }) {
  return (
    <p data-safe-note className="-mt-1 flex items-start gap-3 rounded-xl border border-accent/30 bg-accent/8 px-4 py-3 text-[0.9375rem] leading-relaxed">
      <svg viewBox="0 0 24 24" className="mt-0.5 size-5 shrink-0 text-accent" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z" />
        <path d="M8.5 12l2.5 2.5 4.5-5" />
      </svg>
      <span>{text}</span>
    </p>
  )
}

/**
 * Анимация C «Мост» (образцы — 21st.dev integrations-3 и progress-indicator): биржа ── линия ── дневник.
 * Линия прорисовывается (stroke-dashoffset), пока идёт загрузка — по ней бегут точки (transform), шаги отмечаются галочкой.
 * Отдельный шаг «Только чтение» — главный страх «украдут ли деньги» снят прямо в анимации.
 */
function Bridge({
  exchange,
  kind,
  stage,
  inserted,
  until,
  skipped,
  syncError,
  onClose,
}: {
  exchange: ConnectableId
  kind: 'cex' | 'wallet'
  stage: Exclude<Stage, 'form'>
  inserted: number
  /** длинная история догружается частями: до какого времени уже загружена */
  until: number | null
  /** пары, где данные биржи не сошлись и позиция пропущена */
  skipped: string[]
  syncError: string | null
  onClose: () => void
}) {
  const t = useT()
  const c = t.connections
  const b = c.bridge
  const name = exchangeName(exchange, '')
  const coins = PORTFOLIO_ONLY.has(exchange)
  const order: Exclude<Stage, 'form'>[] = ['saving', 'added', 'checked', 'syncing', 'done']
  const at = order.indexOf(stage === 'syncError' ? 'syncing' : stage)
  const flowing = stage === 'saving' || stage === 'syncing'
  const steps = [
    { done: at >= 1, text: kind === 'cex' ? b.keySaved : b.walletSaved },
    { done: at >= 2, text: kind === 'cex' ? b.readOnly : b.public },
    {
      done: stage === 'done',
      failed: stage === 'syncError',
      text:
        stage === 'done'
          ? inserted
            ? fmt(coins ? b.coinsLoaded : b.loaded, { n: inserted })
            : coins
              ? b.coinsNothing
              : b.loadedNothing
          : stage === 'syncError'
            ? (syncError ?? c.errors.UNKNOWN)
            : coins
              ? b.coinsLoading
              : b.loading,
    },
  ]
  return (
    <div data-bridge data-stage={stage} className="flex flex-col gap-4" aria-live="polite">
      <div className="flex items-center gap-2">
        <span className="grid min-w-0 flex-1 place-items-center gap-1 rounded-xl border border-border bg-surface-2/50 px-2 py-3 text-center">
          <ExchangeLogo id={exchange} className="size-8 rounded-lg" />
          <span className="truncate text-sm font-semibold">{name}</span>
          <span className="text-xs text-muted">{kind === 'cex' ? b.readKey : b.address}</span>
        </span>
        <svg viewBox="0 0 120 12" className={`bridge-line h-3 w-24 shrink-0 text-primary sm:w-32 ${at >= 1 ? 'drawn' : ''}`} preserveAspectRatio="none" aria-hidden>
          <path d="M2 6H118" stroke="var(--color-border)" strokeWidth={2} strokeDasharray="3 4" fill="none" />
          <path d="M2 6H118" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" fill="none" className="draw-path" style={{ '--len': 116 } as React.CSSProperties} />
          {flowing && [0, 1, 2].map((k) => <circle key={k} cx="2" cy="6" r="2.6" fill="currentColor" className="bridge-dot" style={{ animationDelay: `${k * 0.35}s` }} />)}
        </svg>
        <span
          className={`relative grid min-w-0 flex-1 place-items-center rounded-xl border border-primary/50 bg-primary/8 px-2 py-3 text-center ${flowing ? 'beam-run' : ''}`}
          style={{ '--beam-fill': 'color-mix(in srgb, var(--color-primary) 8%, var(--color-surface))' } as React.CSSProperties}
        >
          <span className="truncate text-sm font-semibold">{t.app.name}</span>
          <span className="text-xs text-muted">{b.journal}</span>
        </span>
      </div>

      {at >= 2 && <p className="text-sm font-medium">{stage === 'done' ? fmt(coins ? b.walletDone : b.connectedDone, { name }) : fmt(c.added, { name })}</p>}

      <ol className="flex flex-col gap-2">
        {steps.map((s, i) => (
          <li key={i} data-step={s.done ? 'done' : s.failed ? 'failed' : 'pending'} className="flex items-center gap-2.5 text-sm">
            <span className="grid size-6 shrink-0 place-items-center">
              {s.done ? (
                <CheckMark className="size-5 text-up" />
              ) : s.failed ? (
                <span className="size-2.5 rounded-full bg-down" aria-hidden />
              ) : (
                <span className={`size-4 rounded-full border-2 border-border ${at + 1 === i || (i === 2 && stage === 'syncing') ? 'animate-spin border-t-primary' : ''}`} aria-hidden />
              )}
            </span>
            <span className={s.failed ? 'text-loss' : s.done ? '' : 'text-muted'}>{i === 2 && stage === 'syncing' ? <Shimmer>{s.text}</Shimmer> : s.text}</span>
          </li>
        ))}
      </ol>

      {stage === 'done' && until !== null && (
        <p data-loaded-until className="text-sm text-muted">
          {fmt(c.loadedUntil, { date: dateWithYear().format(new Date(until)) })}
        </p>
      )}

      {stage === 'done' && skipped.length > 0 && <p className="text-sm text-warning">{fmt(c.syncedSkipped, { pairs: skipped.join(', ') })}</p>}

      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-muted">{stage === 'syncing' ? b.background : ''}</p>
        <Button type="button" variant={stage === 'done' ? 'primary' : 'secondary'} onClick={onClose} disabled={stage === 'saving' || stage === 'added'}>
          {stage === 'syncing' ? b.hide : b.close}
        </Button>
      </div>
    </div>
  )
}
