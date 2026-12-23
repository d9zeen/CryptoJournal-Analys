/// <reference types="vitest/config" />
import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath, URL } from 'node:url'

/**
 * Защита страницы в браузере (только в боевой сборке — в dev мешала бы горячей перезагрузке).
 * GitHub Pages не умеет отдавать свои заголовки, поэтому политику кладём в <meta>.
 * CSP: скрипты — только наши файлы (никаких чужих скриптов и inline-кода),
 * сеть — только наш сайт, наш Supabase и публичный API Hyperliquid (история сделок по адресу кошелька), картинки — наши, Supabase и data:/blob: (QR-код, превью).
 */
function securityMeta(supabaseUrl: string): Plugin {
  const origin = supabaseUrl ? new URL(supabaseUrl).origin : ''
  const wss = origin.replace(/^https:/, 'wss:')
  const WALLET_RPC_HOSTS = ['ethereum', 'arbitrum-one', 'base', 'optimism', 'bsc', 'polygon-bor', 'solana'].map((n) => `https://${n}-rpc.publicnode.com`)
  const CANDLE_HOSTS = ['https://api.bybit.com', 'https://api.binance.com', 'https://fapi.binance.com', 'https://www.okx.com']
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${origin}`,
    // кошельки (0021): публичные узлы сетей PublicNode — только чтение балансов (lib/portfolio/wallets.ts)
    // график сделки (17.11.2026): свечи — публичные API бирж без ключа (lib/candles.ts)
    `connect-src 'self' ${origin} ${wss} https://api.hyperliquid.xyz ${WALLET_RPC_HOSTS.join(' ')} ${CANDLE_HOSTS.join(' ')}`,
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-src 'none'",
    "worker-src 'self' blob:",
    'upgrade-insecure-requests',
  ].join('; ')
  return {
    name: 'security-meta',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace(
        '<meta charset="UTF-8" />',
        `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />\n    <meta name="referrer" content="strict-origin-when-cross-origin" />`,
      )
    },
  }
}

/**
 * Предзагрузка шрифтов первого экрана (аудит 04.12.2026: шрифт заголовков догружался поздно — текст перескакивал).
 * Имена файлов шрифтов — с хешем сборки, а язык сайта известен только в браузере: сборка кладёт в <meta name="cj-fonts">
 * адреса заголовочного (Unbounded) и основного (Manrope) шрифта для каждого языка, а public/theme-init.js (inline-скрипты
 * запрещены CSP) ставит <link rel="preload"> только для языка сайта. Адреса — свои (font-src 'self'), с учётом BASE_PATH.
 */
function fontPreload(): Plugin {
  let base = '/'
  return {
    name: 'font-preload',
    apply: 'build',
    configResolved(c) {
      base = c.base
    },
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        const files = Object.keys(ctx.bundle ?? {})
        const pick = (font: string, subset: string) => files.find((f) => new RegExp(`/${font}-${subset}-wght-normal-[^/]+\\.woff2$`).test(`/${f}`))
        const list = (subset: string) => ['unbounded', 'manrope'].map((f) => pick(f, subset)).filter(Boolean).map((f) => base + f).join(',')
        const content = `en:${list('latin')};ru:${list('cyrillic')}`
        return html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta name="cj-fonts" content="${content}" />`)
      },
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), 'VITE_'), ...process.env }
  return {
    // Подпапка сайта. Локально и на Cloudflare — '/'; на GitHub Pages сборка получает BASE_PATH=/CryptoJournal-Analys/
    base: process.env.BASE_PATH || '/',
    plugins: [react(), tailwindcss(), securityMeta(env.VITE_SUPABASE_URL ?? ''), fontPreload()],
    resolve: {
      alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
    },
    build: {
      sourcemap: false, // исходники не выкладываем
      // шрифты — всегда отдельными файлами: встроенные data:-шрифты блокирует CSP (font-src 'self')
      assetsInlineLimit: (file) => (file.endsWith('.woff2') || file.endsWith('.woff') ? false : undefined),
    },
    test: {
      // тесты логики — только в src; сквозные (e2e/) запускает Playwright: npm run test:e2e
      include: ['src/**/*.test.ts', 'supabase/functions/**/*.test.ts'],
      // тесты написаны под русские тексты и форматы; английские проверяются отдельно (setLang('en') в самом тесте)
      setupFiles: ['src/test-setup.ts'],
      // тесты бирж (lib/sync/sim.test.ts) считают по 3–4 с: на занятой машине обычных 5 с не хватало, и они падали без ошибки в расчётах
      testTimeout: 30_000,
      // theme.css читает тест оттенков (src/lib/themeVariants.test.ts, импорт ?raw) — без этого Vitest отдаёт CSS пустой строкой
      css: { include: [/theme\.css/] },
    },
  }
})
