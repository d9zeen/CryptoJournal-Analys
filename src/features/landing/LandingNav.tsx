/**
 * Меню главной с 1024px — «капсула с лампой» (вариант 1 владельца 24.12.2026; образец — 21st.dev tubelight-navbar):
 * пункты в пилюле, над пунктом раздела, который сейчас на экране, горит «лампа» — чёрточка цвета кнопок с мягким светом вниз.
 * Наведёшь на другой пункт — лампа и подложка переезжают к нему, уведёшь мышь — возвращаются к разделу на экране.
 * Лампа едет только transform (translateX), подложка у каждого пункта своя и проявляется прозрачностью — ширина не анимируется.
 * Листание страницы — обычное (переходы между разделами владелец отклонил).
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useT } from '@/i18n'
import { SupportMenu } from '@/components/SupportMenu'

type Key = 'features' | 'pricing' | 'faq'
/** пункт меню → разделы страницы, которые к нему относятся («Дневник изнутри» идёт сразу за чеками — это тоже «Как это работает») */
const ITEMS: [Key, string[]][] = [
  ['features', ['features', 'inside']],
  ['pricing', ['pricing']],
  ['faq', ['faq']],
]

/** Какой пункт сейчас на экране: раздел, через который проходит линия на 35 % высоты окна */
function onScreen(): Key | null {
  const line = window.innerHeight * 0.35
  for (const [key, ids] of ITEMS)
    for (const id of ids) {
      const r = document.getElementById(id)?.getBoundingClientRect()
      if (r && r.top <= line && r.bottom > line) return key
    }
  return null
}

export function LandingNav() {
  const l = useT().landing
  const [active, setActive] = useState<Key | null>(null)
  const [hover, setHover] = useState<Key | null>(null)
  const [size, setSize] = useState(0)
  const nav = useRef<HTMLElement>(null)
  const lamp = useRef<HTMLSpanElement>(null)
  const links = useRef<Partial<Record<Key, HTMLAnchorElement | null>>>({})
  const shown = useRef(false)
  const lit = hover ?? active

  useEffect(() => {
    let raf = 0
    const check = () => {
      raf = 0
      setActive(onScreen())
    }
    const later = () => {
      if (!raf) raf = requestAnimationFrame(check)
    }
    // пришли по ссылке на раздел (…/#pricing): страница собирается после загрузки, сам браузер к разделу не прокручивает
    const id = decodeURIComponent(window.location.hash.slice(1))
    if (id) document.getElementById(id)?.scrollIntoView()
    check()
    window.addEventListener('scroll', later, { passive: true })
    window.addEventListener('resize', later)
    // шрифт догрузился или сменился язык — пункты стали другой ширины: лампу поставить заново
    const ro = new ResizeObserver(() => setSize((n) => n + 1))
    if (nav.current) ro.observe(nav.current)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('scroll', later)
      window.removeEventListener('resize', later)
      ro.disconnect()
    }
  }, [])

  useLayoutEffect(() => {
    const el = lamp.current
    const a = lit ? links.current[lit] : null
    if (!el) return
    if (!a) {
      el.dataset.on = 'false'
      shown.current = false
      return
    }
    const x = `translateX(${a.offsetLeft + a.offsetWidth / 2}px)`
    // лампа загорается на месте, а не прилетает с края капсулы
    if (!shown.current) {
      el.style.transition = 'opacity 0.3s'
      el.style.transform = x
      void el.offsetWidth
      el.style.transition = ''
    } else el.style.transform = x
    el.dataset.on = 'true'
    shown.current = true
  }, [lit, size])

  return (
    <nav ref={nav} data-landing-nav onMouseLeave={() => setHover(null)} className="landing-capsule relative hidden items-center rounded-full border border-border bg-surface/80 p-1 text-sm whitespace-nowrap backdrop-blur lg:flex">
      <span ref={lamp} aria-hidden data-on="false" className="nav-lamp" />
      {ITEMS.map(([key]) => (
        <a
          key={key}
          ref={(el) => {
            links.current[key] = el
          }}
          href={`#${key}`}
          data-lit={lit === key || undefined}
          aria-current={active === key ? 'location' : undefined}
          onMouseEnter={() => setHover(key)}
          onFocus={() => setHover(key)}
          onBlur={() => setHover(null)}
          onClick={() => setActive(key)}
          className="nav-pill relative rounded-full px-3 py-1.5 xl:px-4 font-medium text-muted transition-colors duration-300 hover:text-text data-[lit]:text-text"
        >
          <span className="relative z-[2]">{l.nav[key]}</span>
        </a>
      ))}
      {/* «Поддержка» — после черты, как в капсуле приложения: не раздел страницы, лампы над ней нет */}
      <span className="mx-1 h-4 w-px bg-border xl:mx-1.5" aria-hidden />
      <SupportMenu variant="capsule" align="right" />
    </nav>
  )
}
