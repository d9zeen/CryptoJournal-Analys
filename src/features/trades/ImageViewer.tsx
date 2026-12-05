import { useEffect, useRef } from 'react'
import { fmt, useT } from '@/i18n'
import { useReturnFocus } from '@/lib/focus'

type Props = {
  urls: (string | null)[]
  index: number
  onIndex: (i: number) => void
  onClose: () => void
}

/**
 * Просмотр картинок на весь экран: стрелки ← →, Esc, свайп не нужен — кнопки крупные.
 * Окно с названием, фокус сразу на «Закрыть», Tab не уходит под окно, закрыли — фокус обратно на миниатюру (аудит 04.12.2026).
 */
export function ImageViewer({ urls, index, onIndex, onClose }: Props) {
  const t = useT()
  const n = urls.length
  const go = (d: number) => onIndex((index + d + n) % n)
  const box = useRef<HTMLDivElement>(null)
  const close = useRef<HTMLButtonElement>(null)
  useReturnFocus()
  useEffect(() => close.current?.focus(), [])

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
      if (e.key === 'Tab' && box.current) {
        // фокус ходит по кругу внутри окна
        const items = [...box.current.querySelectorAll<HTMLElement>('a[href], button')]
        const first = items[0]
        const last = items[items.length - 1]
        if (!box.current.contains(document.activeElement)) {
          e.preventDefault()
          first?.focus()
        } else if (e.shiftKey && document.activeElement === first) {
          e.preventDefault()
          last?.focus()
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault()
          first?.focus()
        }
      }
      if (e.key === 'ArrowLeft' && n > 1) onIndex((index - 1 + n) % n)
      if (e.key === 'ArrowRight' && n > 1) onIndex((index + 1) % n)
    }
    window.addEventListener('keydown', onKey)
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = overflow
    }
  }, [index, n, onIndex, onClose])

  const url = urls[index]
  const btn = 'rounded-full bg-surface-2/90 px-4 py-2 text-lg text-text hover:bg-surface'
  return (
    <div ref={box} role="dialog" aria-modal="true" aria-label={n > 1 ? `${t.tradeForm.viewerTitle} · ${fmt(t.tradeForm.viewerCount, { i: index + 1, n })}` : t.tradeForm.viewerTitle} className="fixed inset-0 z-50 flex flex-col bg-bg/95" onClick={onClose}>
      <div className="flex items-center justify-between p-3 text-sm text-muted">
        <span>{n > 1 ? fmt(t.tradeForm.viewerCount, { i: index + 1, n }) : ''}</span>
        <button ref={close} type="button" className={btn} onClick={onClose} aria-label={t.tradeForm.viewerClose}>
          ✕
        </button>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center px-2 pb-4">
        {url && (
          <a href={url} target="_blank" rel="noreferrer" aria-label={t.tradeForm.viewerOpen} onClick={(e) => e.stopPropagation()} className="max-h-full">
            <img src={url} alt="" className="max-h-[80dvh] max-w-full rounded-lg object-contain" />
          </a>
        )}
      </div>
      {n > 1 && (
        <div className="flex justify-center gap-4 pb-6" onClick={(e) => e.stopPropagation()}>
          <button type="button" className={btn} onClick={() => go(-1)} aria-label={t.tradeForm.viewerPrev}>
            ←
          </button>
          <button type="button" className={btn} onClick={() => go(1)} aria-label={t.tradeForm.viewerNext}>
            →
          </button>
        </div>
      )}
    </div>
  )
}
