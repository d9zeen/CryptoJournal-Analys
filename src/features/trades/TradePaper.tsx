/**
 * Чек сделки на её странице (владелец 25.12.2026: «давай с чеком») — вместо анкеты из полей: вход, выход, размер, из чего сложился результат и «Итого».
 * Бумага — та же, что у «Чека за каждую ошибку» на главной (.receipt-* в theme.css), печатается один раз при открытии сделки.
 * Считает по полям формы: правишь цену («Изменить») — чек меняется сразу. Отметил ошибку — на чеке появляется штамп.
 */
import type { CSSProperties, ReactNode } from 'react'
import { fmt, useT } from '@/i18n'
import { exchangeName } from '@/lib/exchanges'
import { formatDateTime, formatDuration, formatPercent, formatPnl, formatPrice, formatR, formatUsd, localInputToIso } from '@/lib/format'
import { parseDecimal } from '@/lib/parse'
import { receiptNumbers } from '@/lib/calc/receipt'
import { tradeBill } from '@/lib/calc/tradePaper'
import { useTradeIconUrl } from '@/features/portfolio/CoinChip'
import type { computeDerived, FormState } from './formLogic'
import { receiptHead, signedPct } from './receiptCanvas'

const PRINT = { '--print': '0.9s', '--print-delay': '0s', '--sway': 'receipt-swing', '--sway-time': 1.3 } as CSSProperties

type Props = {
  form: FormState
  derived: ReturnType<typeof computeDerived>
  title: string | null
  /** теги ошибок: из списков человека, на главной — из примера */
  mistakes: { id: string; name: string }[]
  /** false — чек ещё в прорези: на главной печатается, когда до него доехали */
  print?: boolean
}

export function TradePaper({ form, derived: d, title, mistakes, print = true }: Props) {
  const t = useT()
  const p = t.tradeForm.paper
  const icon = useTradeIconUrl(form.symbol, title)

  const exitPrice = form.isClosed ? parseDecimal(form.exitPrice) : null
  const n = receiptNumbers({ market_type: form.marketType, leverage: parseDecimal(form.leverage) ?? 1, size_usd: d.sizeUsd ?? 0, pnl: d.pnl, r_multiple: d.r })
  const bill = tradeBill({
    marketType: form.marketType,
    side: form.side,
    entryPrice: d.entryPrice ?? NaN,
    exitPrice,
    sizeUsd: d.sizeUsd ?? NaN,
    fee: parseDecimal(form.fee) ?? 0,
    funding: parseDecimal(form.funding) ?? 0,
    pnl: d.pnl,
  })
  const head = receiptHead(form.symbol, form.side, n.leverage, t)
  const entryAt = localInputToIso(form.entryAt)
  const exitAt = form.isClosed ? localInputToIso(form.exitAt) : null
  const held = entryAt && exitAt ? Date.parse(exitAt) - Date.parse(entryAt) : null
  const stop = parseDecimal(form.stopLoss)
  const take = parseDecimal(form.takeProfit)
  const stamps = mistakes.filter((m) => form.tagIds.includes(m.id))
  const priceLine = (move: number) => (move === 0 ? p.priceSame : fmt(move > 0 ? p.priceUp : p.priceDown, { pct: formatPercent(Math.abs(move), 2) }))

  return (
    <section aria-label={t.receipt.title} data-trade-paper data-receipts={print ? 'print' : 'wait'}>
      <div aria-hidden className="relative z-10 h-3 rounded-full border border-border bg-surface-2" />
      <div className="receipt-clip mx-3 -mt-3" style={PRINT}>
        <div className="receipt-sway">
          <div className="receipt-feed">
            <div className="receipt bg-paper px-5 pt-9 pb-10 text-paper-ink 2xl:px-7">
              <div className="flex items-center gap-3">
                {icon && <img src={icon} alt="" className="size-9 shrink-0 rounded-full" />}
                <div className="min-w-0">
                  {title ? (
                    <p className="text-base leading-snug font-semibold text-pretty">{title}</p>
                  ) : (
                    <p className="text-xl leading-tight font-semibold break-words">
                      {head.coin}
                      <span className="font-normal opacity-75">{head.rest}</span>
                    </p>
                  )}
                  <p className="mt-0.5 text-sm opacity-80">
                    {head.side} · {exchangeName(form.exchange, t.exchange.other)} · <span className="whitespace-nowrap">{t.market[form.marketType]}</span>
                  </p>
                </div>
              </div>

              <Rows>
                <Row label={t.receipt.entry} value={formatPrice(d.entryPrice)} note={entryAt && formatDateTime(entryAt)} />
                {form.isClosed ? (
                  <Row
                    label={t.receipt.exit}
                    value={formatPrice(exitPrice)}
                    note={exitAt && [formatDateTime(exitAt), held !== null && held > 0 ? fmt(p.after, { time: formatDuration(held) }) : ''].filter(Boolean).join(' · ')}
                  />
                ) : (
                  <Row label={t.receipt.exit} value={p.open} />
                )}
              </Rows>

              <Rows>
                <Row label={p.size} value={formatUsd(d.sizeUsd)} />
                {n.leverage && d.sizeUsd !== null && <Row label={p.margin} value={formatUsd(d.sizeUsd / n.leverage)} />}
                {stop !== null && <Row label={p.stop} value={formatPrice(stop)} />}
                {take !== null && <Row label={p.take} value={formatPrice(take)} />}
              </Rows>

              {bill && (bill.move !== null || bill.fee !== 0 || bill.funding !== 0) && (
                <Rows data-paper-bill>
                  <Row label={bill.move !== null ? priceLine(bill.move) : p.gross} value={formatPnl(bill.gross)} />
                  {bill.fee !== 0 && <Row label={p.fee} value={formatPnl(-bill.fee)} />}
                  {bill.funding !== 0 && <Row label={p.funding} value={formatPnl(bill.funding)} />}
                </Rows>
              )}

              {form.isClosed && (
                <div className="mt-3 border-t border-dashed border-current/40 pt-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <span className="font-semibold">{p.total}</span>
                    <span data-paper-total className="num ml-auto text-4xl leading-tight font-semibold whitespace-nowrap 2xl:text-5xl">
                      {formatPnl(d.pnl)}
                    </span>
                  </div>
                  {n.pct !== null && (
                    <p className="num mt-1.5 text-right text-sm opacity-80">
                      {[fmt(n.leverage ? p.ofMargin : p.ofSize, { pct: signedPct(n.pct) }), d.r !== null ? formatR(d.r) : ''].filter(Boolean).join(' · ')}
                    </p>
                  )}
                </div>
              )}

              {stamps.length > 0 && (
                <ul className="mt-5 flex flex-wrap justify-center gap-x-3 gap-y-2.5" data-paper-stamps>
                  {stamps.map((m) => (
                    <li key={m.id} className="receipt-stamp max-w-full rounded border-2 border-current/55 px-2.5 py-0.5 text-sm font-semibold break-words uppercase opacity-80">
                      {m.name}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}

function Rows({ children, ...rest }: { children: ReactNode }) {
  return (
    <dl {...rest} className="mt-3 border-t border-dashed border-current/40 pt-2.5">
      {children}
    </dl>
  )
}

function Row({ label, value, note }: { label: string; value: string; note?: string | null }) {
  return (
    <div className="grid grid-cols-[1fr_auto] items-baseline gap-x-3 py-1">
      <dt className="opacity-80">{label}</dt>
      <dd className="num text-right font-medium">{value}</dd>
      {note && <dd className="num col-span-2 text-xs opacity-75">{note}</dd>}
    </div>
  )
}
