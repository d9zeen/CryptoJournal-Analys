/**
 * «Как выглядит дневник изнутри» на главной (вариант А владельца, 19.11.2026; образцы — 21st.dev shadcnblocks feature108, Refero · Linear):
 * капсула вкладок по центру (как вкладки «Разбора») → строка о выбранном экране → одно большое окно, как превью дашборда на первом экране.
 * С 01.12.2026 в окне не снимки, а живой пример (владелец: «сделай так, чтобы я мог взаимодействовать, а то просто фотки»):
 * настоящие экраны дневника на 60 демо-сделках (landing/diary) — сделка чеком с графиком рядом и полями по «Изменить», фильтры и сортировка списка,
 * «Разбор» с лентой и вкладками. Экраны связаны: строка списка и карточка «Разбора» → сделка, «Сохранить» меняет сделку в примере.
 * Чек, график, лента, таблица и заголовок «Разбора» — те же компоненты, что в дневнике (26.12.2026, владелец: «поменяй на то, как теперь выглядит на самом сайте»):
 * меняется страница — меняется и пример. Отдельной вкладки «График сделки» нет: график теперь на странице сделки.
 * Всё в памяти страницы — без базы и сети; перезагрузка возвращает как было.
 * Вкладки переключаются только по нажатию (сами не листаются); стрелки ← → — по правилам ARIA (lib/radioKeys).
 */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { useT } from '@/i18n'
import { radioKeys } from '@/lib/radioKeys'
import { useMediaQuery } from '@/lib/useMediaQuery'
import { prefersReducedMotion } from '@/lib/motion'
import { EMPTY_FILTERS, type TradeFilters } from '@/features/trades/filters'
import type { TradeWithTags } from '@/types/db'
import { CoinIconsOverride } from '@/features/portfolio/CoinChip'
import { DIARY_COIN_ICONS } from './coins'
import { diaryTrades } from './diary/data'
import { useDiaryNames } from './diary/names'
import { DiaryList } from './diary/DiaryList'
import { DiaryTrade, loadDiaryChart } from './diary/DiaryTrade'
import { DiaryAnalysis } from './diary/DiaryAnalysis'

const SCREENS = ['trade', 'list', 'analysis'] as const

/**
 * Масштаб экранов в окне (владелец 02.12.2026: «плашка занимает слишком много места — сделай меньше или адаптируй под разрешения»):
 * от 1024px — 85 %, как превью приложения (в окно помещается больше), на планшете и телефоне — как есть (текст не мельче 12px).
 */
const SCALE_LG = 0.85

/**
 * Уменьшает содержимое через transform (ширина 1/scale, высота — по ResizeObserver), а не zoom:
 * Recharts 3 сам пересчитывает координаты мыши при transform (getRelativeCoordinate), подсказки графика стоят под курсором.
 * Не ниже окна: иначе на пустом периоде «Разбора» календарь обрезался бы по короткому содержимому.
 */
function Scaled({ scale, children }: { scale: number; children: ReactNode }) {
  const inner = useRef<HTMLDivElement>(null)
  const [height, setHeight] = useState<number>()
  useLayoutEffect(() => {
    const el = inner.current
    if (!el || scale === 1) return
    const ro = new ResizeObserver(() => setHeight(el.offsetHeight * scale))
    ro.observe(el)
    setHeight(el.offsetHeight * scale)
    return () => ro.disconnect()
  }, [scale])
  if (scale === 1) return <>{children}</>
  return (
    <div style={{ height }} className="min-h-full overflow-hidden" data-diary-scale={scale}>
      <div ref={inner} style={{ width: `${100 / scale}%`, transform: `scale(${scale})`, transformOrigin: '0 0' }}>
        {children}
      </div>
    </div>
  )
}

type Screen = (typeof SCREENS)[number]

/** С какой сделки начинается пример: убыточная, со стопом и отмеченной ошибкой — видно, что дневник считает и что ты отметил */
function firstTrade(trades: TradeWithTags[]): string {
  return (trades.find((x) => x.trade_mistakes.length > 0 && Number(x.pnl) < 0 && x.stop_loss !== null) ?? trades[0]).id
}

export function DiaryTabs() {
  const t = useT()
  const d = t.landing.inside
  const names = useDiaryNames()
  const [trades, setTrades] = useState<TradeWithTags[]>(() => diaryTrades())
  const [cur, setCur] = useState<Screen>('trade')
  const [currentId, setCurrentId] = useState<string | null>(() => firstTrade(trades))
  // форма пересоздаётся только когда открыли другую сделку (не после «Сохранить» — иначе пропала бы строка «Сохранено»)
  const [formKey, setFormKey] = useState(0)
  const [filters, setFilters] = useState<TradeFilters>(EMPTY_FILTERS)
  const id = useId()
  const body = useRef<HTMLDivElement>(null)
  const scale = useMediaQuery('(min-width: 1024px)') ? SCALE_LG : 1
  // чек печатается и линия графика рисуется, когда окно на экране (блок собирается заранее, за 800px)
  const [shown, setShown] = useState(() => prefersReducedMotion() || typeof IntersectionObserver === 'undefined')
  const [bar, setBar] = useState<HTMLElement | null>(null)
  useEffect(() => {
    loadDiaryChart().catch(() => {}) // не вышло — попробует ещё раз сам график (lazyPart)
    const el = body.current
    if (shown || !el) return
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) setShown(true)
      },
      { threshold: 0.25 },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [shown])

  const current = useMemo(() => trades.find((x) => x.id === currentId) ?? null, [trades, currentId])

  const go = (s: Screen) => {
    setCur(s)
    body.current?.scrollTo({ top: 0 })
  }
  const open = (tradeId: string | null) => {
    setCurrentId(tradeId)
    setFormKey((k) => k + 1)
    go('trade')
  }

  return (
    <div data-diary className="flex w-full flex-col items-center gap-4">
      <div
        role="tablist"
        aria-label={d.tabsLabel}
        onKeyDown={radioKeys}
        className="flex max-w-full items-center gap-0.5 overflow-x-auto overflow-y-hidden rounded-full border border-border bg-surface p-1 shadow-sm"
      >
        {SCREENS.map((s) => (
          <button
            key={s}
            type="button"
            role="tab"
            id={`${id}-${s}`}
            aria-selected={cur === s}
            aria-controls={`${id}-panel`}
            tabIndex={cur === s ? 0 : -1}
            onClick={() => go(s)}
            className={`relative shrink-0 rounded-full px-3 py-2 text-sm font-medium whitespace-nowrap transition-colors sm:px-4 ${cur === s ? 'bg-surface-2 text-text' : 'text-muted hover:text-text'}`}
          >
            {cur === s && <span className="absolute -top-1 left-1/2 h-1 w-6 -translate-x-1/2 rounded-full bg-primary" aria-hidden />}
            {d.tabs[s]}
          </button>
        ))}
      </div>
      <p data-diary-line className="min-h-[3lh] max-w-3xl text-center text-base text-balance text-muted sm:min-h-[2lh] lg:min-h-0 lg:max-w-none lg:text-sm">
        {d.lines[cur]}
      </p>
      {/* окно — как превью дашборда на первом экране; высота не меняется при смене вкладки, длинный экран листается внутри */}
      <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-${cur}`} data-diary-panel={cur} className="w-full rounded-xl border border-border bg-surface/40 p-2 sm:p-3">
        <div className="flex items-center justify-between gap-3 px-2 pt-1 pb-2.5">
          <span className="flex items-center gap-1.5" aria-hidden>
            <i className="size-2.5 rounded-full bg-border" />
            <i className="size-2.5 rounded-full bg-border" />
            <i className="size-2.5 rounded-full bg-border" />
          </span>
          <span className="flex min-w-0 items-center gap-3 text-xs text-muted">
            <span className="hidden truncate sm:inline">{d.demo.window}</span>
            <Link to="/demo" className="shrink-0 font-medium text-primary underline-offset-4 hover:underline">
              {d.demo.openDemo} →
            </Link>
          </span>
        </div>
        {/* высота — по экрану: заголовок блока, вкладки и окно помещаются на один экран (от 420 до 640px; на телефоне 560px) */}
        <div ref={body} data-diary-body className="h-[560px] overflow-y-auto rounded-lg border border-border bg-bg p-3 sm:h-[clamp(420px,calc(100svh-24rem),640px)] sm:p-4">
          <Scaled scale={scale}>
            <CoinIconsOverride.Provider value={DIARY_COIN_ICONS}>
              {cur === 'list' && <DiaryList trades={trades} names={names} filters={filters} onFilters={setFilters} onOpen={open} onNew={() => open(null)} />}
              {cur === 'trade' && (
                <DiaryTrade
                  key={formKey}
                  trade={current}
                  names={names}
                  shown={shown}
                  bar={bar}
                  onBack={() => go('list')}
                  onSave={(saved) => {
                    setTrades((all) => (all.some((x) => x.id === saved.id) ? all.map((x) => (x.id === saved.id ? saved : x)) : [saved, ...all]))
                    setCurrentId(saved.id)
                    body.current?.scrollTo({ top: 0 })
                  }}
                />
              )}
              {cur === 'analysis' && <DiaryAnalysis trades={trades} names={names} onOpen={open} />}
            </CoinIconsOverride.Provider>
          </Scaled>
          {/* сюда DiaryTrade ставит полосу «Отмена / Сохранить» (портал): внутри Scaled sticky не работает — там overflow и transform */}
          <div className="sticky bottom-0 overflow-hidden">
            <div ref={setBar} className="origin-bottom-left" style={scale === 1 ? undefined : { width: `calc(${100 / scale}% - 2px)`, transform: `scale(${scale})` }} />
          </div>
        </div>
      </div>
    </div>
  )
}
