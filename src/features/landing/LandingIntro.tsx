/**
 * Заставка главной (владелец 24.12.2026: «когда заходишь на сайт — один раз высвечивается глаз, а листаешь — просто вниз»).
 * Один раз за сеанс (sessionStorage cj-intro-seen), около 2,7 с: по центру вспыхивает полоска света, из неё открывается глаз логотипа,
 * за ним мягкое свечение и два кольца, под ним по буквам — название; глаз поглядывает туда, куда сейчас полетит, — и улетает
 * в логотип шапки, а страница проявляется и начинает свои анимации (заголовок по словам и т. д. стоят на паузе, пока идёт заставка).
 * Нажатие, клавиша, колесо, свайп — сразу улетает. Не показывается: по ссылке на раздел (#pricing), при «уменьшить движение», без sessionStorage.
 * Только transform и opacity. CSS — .intro-* в theme.css; e2e — landing-intro.spec.ts (в остальных тестах выключена: db.landingIntro).
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { EyeMark } from '@/components/EyeMark'
import { useT } from '@/i18n'

const KEY = 'cj-intro-seen'
/** глаз смотрит на логотип шапки, потом летит туда */
const GLANCE_AT = 1350
const FLY_AT = 1850
const FLY_MS = 800
const SKIP_MS = 450

function shouldPlay() {
  try {
    if (sessionStorage.getItem(KEY)) return false
  } catch {
    return false
  }
  if (window.location.hash) return false
  return !window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/** Глаз в логотипе шапки (на узких экранах виден другой из двух) */
function logoEye() {
  return [...document.querySelectorAll<HTMLElement>('[data-landing-logo] canvas')].map((c) => c.getBoundingClientRect()).find((r) => r.width > 0)
}

export function LandingIntro() {
  const name = useT().app.name
  const [play] = useState(shouldPlay)
  const [done, setDone] = useState(!play)
  const root = useRef<HTMLDivElement>(null)
  const eye = useRef<HTMLDivElement>(null)

  // до первого кадра: глаз шапки спрятан, анимации первого экрана — на паузе
  useLayoutEffect(() => {
    if (!play) return
    const html = document.documentElement
    html.classList.add('landing-intro')
    try {
      sessionStorage.setItem(KEY, '1')
    } catch {
      /* без хранилища заставки и так нет */
    }
    return () => html.classList.remove('landing-intro', 'landing-intro-out')
  }, [play])

  useEffect(() => {
    if (done) document.documentElement.classList.remove('landing-intro', 'landing-intro-out')
  }, [done])

  useEffect(() => {
    if (!play) return
    const timers: number[] = []
    let flown = false
    const fly = (fast: boolean) => {
      if (flown) return
      flown = true
      const box = root.current
      const e = eye.current
      if (!box || !e) return setDone(true)
      const ms = fast ? SKIP_MS : FLY_MS
      box.dataset.phase = fast ? 'skip' : 'out'
      document.documentElement.classList.add('landing-intro-out')
      const to = logoEye()
      const from = e.getBoundingClientRect()
      if (to && from.width) {
        const dx = to.left + to.width / 2 - (from.left + from.width / 2)
        const dy = to.top + to.height / 2 - (from.top + from.height / 2)
        e.animate([{ transform: 'none' }, { transform: `translate(${dx}px, ${dy}px) scale(${to.width / from.width})` }], {
          duration: ms,
          easing: 'cubic-bezier(0.65, 0, 0.35, 1)',
          fill: 'forwards',
        })
      } else e.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms, fill: 'forwards' })
      timers.push(window.setTimeout(() => setDone(true), ms + 40))
    }
    // «поглядывает» на логотип: тот же сигнал, что движение мыши (глаза EyeMark смотрят на указатель)
    timers.push(
      window.setTimeout(() => {
        const to = logoEye()
        if (to) window.dispatchEvent(new PointerEvent('pointermove', { clientX: to.left + to.width / 2, clientY: to.top + to.height / 2 }))
      }, GLANCE_AT),
    )
    timers.push(window.setTimeout(() => fly(false), FLY_AT))
    const skip = () => fly(true)
    const wheel = (ev: WheelEvent) => {
      ev.preventDefault()
      skip()
    }
    window.addEventListener('pointerdown', skip)
    window.addEventListener('keydown', skip)
    window.addEventListener('touchmove', skip, { passive: true })
    window.addEventListener('wheel', wheel, { passive: false })
    return () => {
      timers.forEach(clearTimeout)
      window.removeEventListener('pointerdown', skip)
      window.removeEventListener('keydown', skip)
      window.removeEventListener('touchmove', skip)
      window.removeEventListener('wheel', wheel)
    }
  }, [play])

  if (done) return null
  return (
    <div ref={root} aria-hidden data-landing-intro data-phase="in" className="fixed inset-0 z-50 grid place-items-center">
      <div className="intro-bg absolute inset-0 bg-bg" />
      <div className="relative -mt-[6vh] flex flex-col items-center">
        <div className="relative grid place-items-center">
          <span className="intro-glow" />
          <span className="intro-ring" />
          <span className="intro-ring intro-ring-2" />
          <span className="intro-slit" />
          <div ref={eye} className="intro-eye relative">
            <EyeMark className="h-[min(22vw,200px)] w-[min(33vw,300px)]" />
          </div>
        </div>
        <div className="intro-name mt-6 font-display text-2xl font-semibold tracking-tight sm:text-3xl">
          {[...name].map((c, i) => (
            <span key={i} className="intro-letter inline-block" style={{ animationDelay: `${700 + i * 45}ms` }}>
              {c}
            </span>
          ))}
        </div>
      </div>
    </div>
  )
}
