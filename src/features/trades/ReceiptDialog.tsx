/**
 * Окно «Поделиться» у закрытой сделки (владелец 23.12.2026): бумажный чек, как «Чек за каждую ошибку» на главной, —
 * печатается из прорези теми же стилями (.receipt-* в theme.css), под ним «Скачать» (PNG) и «Скопировать» (картинка в буфер).
 * Рисунок один на окно и на картинку — receiptCanvas.ts. Всё в браузере: в сеть чек не уходит, поэтому работает и у гостя демо.
 * Образец раскладки — 21st.dev whosmariiia/receipt-checkout (пунктир, строки, крупный итог).
 */
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useT } from '@/i18n'
import { Button } from '@/components/ui/Button'
import { CheckMark } from '@/components/CheckMark'
import { useReturnFocus } from '@/lib/focus'
import { coinKey } from '@/lib/coin'
import { coinIconUrl } from '@/lib/coinIconUrl'
import { useCoinLooks } from '@/features/portfolio/coinIcons'
import type { Trade } from '@/types/db'
import { loadCoinImage, loadReceiptFonts, paintReceipt, receiptAlt, receiptFileName, receiptPng, receiptText } from './receiptCanvas'

const PRINT = { '--print': '1.7s', '--print-delay': '0.15s', '--sway': 'receipt-swing', '--sway-time': 1.4 } as CSSProperties
/** логотип монеты не пришёл за это время — чек без него, ждать дольше незачем */
const ICON_WAIT = 1200

export function ReceiptDialog({ trade, onClose }: { trade: Trade; onClose: () => void }) {
  const t = useT()
  const r = t.receipt
  const titleId = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  useReturnFocus('[data-share-trade]')
  const text = useMemo(() => receiptText(trade, t), [trade, t])

  // логотип: undefined — ещё ждём, null — нет или не загрузился
  const key = trade.title ? '' : coinKey(trade.symbol)
  const url = coinIconUrl(useCoinLooks(key ? [key] : [])(key)?.icon ?? null)
  const [icon, setIcon] = useState<HTMLImageElement | null | undefined>(key ? undefined : null)
  useEffect(() => {
    if (!url) return
    let alive = true
    let src = ''
    void loadCoinImage(url).then((img) => {
      src = img?.src ?? ''
      if (alive) setIcon(img)
      else if (src) URL.revokeObjectURL(src)
    })
    return () => {
      alive = false
      if (src) URL.revokeObjectURL(src)
    }
  }, [url])
  useEffect(() => {
    const id = window.setTimeout(() => setIcon((cur) => cur ?? null), ICON_WAIT)
    return () => window.clearTimeout(id)
  }, [])

  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (icon === undefined) return
    let alive = true
    void loadReceiptFonts(text).then(() => {
      if (!alive || !canvas.current) return
      paintReceipt(canvas.current, text, icon)
      setReady(true)
    })
    return () => {
      alive = false
    }
  }, [text, icon])

  useEffect(() => {
    const el = dialog.current
    if (el && !el.open) el.showModal()
  }, [])

  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const id = window.setTimeout(() => setCopied(false), 2000)
    return () => window.clearTimeout(id)
  }, [copied])

  async function download() {
    setError(null)
    try {
      const href = URL.createObjectURL(await receiptPng(text, icon ?? null))
      const a = document.createElement('a')
      a.href = href
      a.download = receiptFileName(trade)
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(href), 1000)
    } catch {
      setError(r.drawFailed)
    }
  }
  async function copy() {
    setError(null)
    try {
      // картинку отдаём обещанием: Safari принимает запись в буфер только прямо из нажатия, без ожидания перед ней
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': receiptPng(text, icon ?? null) })])
      setCopied(true)
    } catch {
      setCopied(false)
      setError(r.copyFailed)
    }
  }

  return (
    <dialog
      ref={dialog}
      data-receipt-dialog
      aria-labelledby={titleId}
      onClose={(e) => e.target === e.currentTarget && onClose()}
      onClick={(e) => e.target === dialog.current && dialog.current?.close()}
      className="m-auto max-h-[94dvh] w-[min(27rem,calc(100%-24px))] overflow-y-auto rounded-2xl border border-border bg-surface p-0 text-text shadow-2xl backdrop:bg-bg/70"
    >
      <div className="flex items-center justify-between gap-3 py-3 pr-3 pl-5">
        <h2 id={titleId} className="font-semibold">
          {r.title}
        </h2>
        <button type="button" onClick={() => dialog.current?.close()} aria-label={r.close} className="grid size-9 place-items-center rounded-lg text-muted transition-colors hover:bg-surface-2 hover:text-text">
          <svg viewBox="0 0 24 24" className="size-4.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
      </div>
      {/* фон — страницы, как и на картинке: что видно здесь, то и скачается */}
      <div data-receipts={ready ? 'print' : 'wait'} className="border-y border-border bg-bg px-4 pt-7 pb-9">
        <div className="mx-auto w-full max-w-[21.75rem]">
          <div aria-hidden className="relative z-10 h-3 rounded-full border border-border bg-surface-2" />
          <div className="receipt-clip mx-3 -mt-3" style={PRINT}>
            <div className="receipt-sway">
              <div className="receipt-feed">
                <canvas ref={canvas} role="img" aria-label={receiptAlt(text, t)} data-receipt-total={text.total} className="block aspect-[324/404] h-auto w-full" />
              </div>
            </div>
          </div>
        </div>
      </div>
      <div className="flex flex-col gap-3 p-4">
        <div className="grid grid-cols-2 gap-3">
          <Button type="button" disabled={!ready} onClick={() => void download()}>
            {r.download}
          </Button>
          <Button type="button" variant="secondary" disabled={!ready} onClick={() => void copy()}>
            {copied && <CheckMark className="size-4 text-up" />}
            {copied ? r.copied : r.copy}
          </Button>
        </div>
        <p role="status" className="sr-only">
          {copied ? r.copied : ''}
        </p>
        {error && (
          <p role="alert" className="text-sm text-loss">
            {error}
          </p>
        )}
      </div>
    </dialog>
  )
}
