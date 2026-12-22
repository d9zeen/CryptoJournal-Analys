/**
 * Иконка монеты: картинка из нашего Storage (bucket coin-icons, её туда кладёт prices-worker),
 * пока иконки нет или она не загрузилась — буквы монеты на плашке (как значки бирж на «Биржах»).
 */
import { useState } from 'react'
import { coinIconUrl } from '@/lib/coinIconUrl'

/** letter = false — без буквы (кружок меньше 12 px: буква туда не влезет, а тикер и так написан рядом) */
export function CoinIcon({ symbol, icon, size = 32, letter = true }: { symbol: string; icon: string | null | undefined; size?: number; letter?: boolean }) {
  const [broken, setBroken] = useState(false)
  const src = broken ? null : coinIconUrl(icon ?? null)
  const box = { width: size, height: size }
  if (src)
    return (
      <img
        src={src}
        alt=""
        aria-hidden
        loading="lazy"
        decoding="async"
        width={size}
        height={size}
        onError={() => setBroken(true)}
        className="shrink-0 rounded-full bg-surface-2 object-cover"
        style={box}
      />
    )
  return (
    <span
      aria-hidden
      className="num grid shrink-0 place-items-center rounded-full bg-surface-2 font-bold text-muted"
      style={{ ...box, fontSize: Math.max(12, Math.round(size * 0.32)) }}
    >
      {/* буквы не мельче 12 px (аудит 04.12.2026); три таких буквы помещаются только в кружок от 36 px — в меньшем одна */}
      {letter && size >= 12 ? symbol.slice(0, size < 36 ? 1 : 3) : null}
    </span>
  )
}
