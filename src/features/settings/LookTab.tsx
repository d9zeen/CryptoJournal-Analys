/** «Настройки → Оформление»: тема и оттенок, цвета плюса и минуса, язык, что показывать на экране. Всё, кроме палитры, — в этом браузере */
import { setLang, useLang, useT, type Lang } from '@/i18n'
import { Segmented } from '@/components/ui/Segmented'
import { Switch } from '@/components/ui/Switch'
import { LANGS } from '@/lib/locale'
import { setTheme, useTheme, type Theme } from '@/lib/theme'
import { setAmountsHidden, useAmountsHidden } from '@/lib/privacy'
import { PaletteStrip } from '@/features/palette/PaletteStrip'
import { setPlanNudgeOff, usePlanNudgeOff } from '@/features/plans/PlanNudge'
import { ThemeVariants } from './ThemeVariants'
import { Block, GRID, Line, ROWS } from './parts'

export function LookTab() {
  const t = useT()
  const a = t.settings.appearance
  const theme = useTheme()
  const lang = useLang()
  const hidden = useAmountsHidden()
  const nudgeOff = usePlanNudgeOff()
  return (
    <div className={GRID}>
      <Block name="theme" title={a.theme}>
        <Segmented<Theme>
          size="lg"
          ariaLabel={a.theme}
          value={theme}
          onChange={setTheme}
          options={[
            { value: 'light', label: a.light },
            { value: 'dark', label: a.dark },
          ]}
        />
        <ThemeVariants />
      </Block>
      <Block name="palette" title={a.paletteTitle}>
        <PaletteStrip />
      </Block>
      <Block name="lang" title={t.lang.label}>
        <Segmented<Lang> size="lg" ariaLabel={t.lang.label} value={lang} onChange={setLang} options={LANGS.map((l) => ({ value: l, label: t.lang.names[l] }))} />
      </Block>
      <Block name="screen" title={a.screenTitle}>
        <div className={ROWS}>
          <Line
            data-hide-amounts
            title={a.hideTitle}
            sub={a.hideHint}
            action={<Switch checked={hidden} onChange={setAmountsHidden} label={<span className="sr-only">{a.hideTitle}</span>} />}
          />
          <Line
            data-nudge-setting
            title={a.nudgeTitle}
            sub={a.nudgeHint}
            action={<Switch checked={!nudgeOff} onChange={(v) => setPlanNudgeOff(!v)} label={<span className="sr-only">{a.nudgeTitle}</span>} />}
          />
        </div>
      </Block>
    </div>
  )
}
