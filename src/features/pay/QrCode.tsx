import { useMemo } from 'react'
import qrcode from 'qrcode-generator'

/**
 * QR-код строки (адрес кошелька) — SVG одним путём, без картинок и innerHTML. Тёмные модули на светлой подложке в обеих темах
 * (токены --color-qr-fg / --color-qr-bg): инвертированный QR многие кошельки не читают.
 */
export function QrCode({ value, size = 168, label }: { value: string; size?: number; label: string }) {
  const { d, n } = useMemo(() => {
    const qr = qrcode(0, 'M')
    qr.addData(value)
    qr.make()
    const n = qr.getModuleCount()
    let d = ''
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + 2} ${r + 2}h1v1h-1z`
    return { d, n }
  }, [value])
  return (
    <svg
      role="img"
      aria-label={label}
      data-qr={value}
      viewBox={`0 0 ${n + 4} ${n + 4}`}
      width={size}
      height={size}
      shapeRendering="crispEdges"
      className="rounded-lg"
      style={{ background: 'var(--color-qr-bg)' }}
    >
      <path d={d} fill="var(--color-qr-fg)" />
    </svg>
  )
}
