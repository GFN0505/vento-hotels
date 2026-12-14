import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import react from '@vitejs/plugin-react'
import { type Connect, defineConfig, type Plugin } from 'vite'
import { serviceWorker } from './sw/service-worker'

// The web app and the API share one origin (decision 0019): in development Vite forwards /api and
// /rpc to the API, so cookies are first-party and no CORS is needed.
// Ports differ from other local projects so both can run at once (decision 0015).
const apiTarget = process.env.VITE_API_PROXY ?? `http://localhost:${process.env.API_PORT ?? 3010}`
const proxy = {
  '/api': { target: apiTarget, changeOrigin: false },
  '/rpc': { target: apiTarget, changeOrigin: false },
  // Paystack's webhook (brick 11b): PUBLIC_BASE_URL is the web origin, as for /api and /rpc.
  '/webhooks': { target: apiTarget, changeOrigin: false },
}

// The menu on guests' phones (Stage 3 brick 2b) is its own small page, menu.html, at /m/<slug>.
// Caddy does the same rewrite in production (deploy/Caddyfile).
export const GUEST_MENU_ROUTE = /^\/m\/[A-Za-z0-9_-]+\/?(\?.*)?$/
// The booking site (Stage 4 brick 1) is its own small page too, book.html, at /book/<slug> and
// /book/manage/<token>.
export const BOOKING_SITE_ROUTE = /^\/book\/(manage\/)?[A-Za-z0-9_-]+\/?(\?.*)?$/
function guestMenuPage(): Plugin {
  const rewrite: Connect.NextHandleFunction = (request, _response, next) => {
    if (request.url && GUEST_MENU_ROUTE.test(request.url)) request.url = '/menu.html'
    else if (request.url && BOOKING_SITE_ROUTE.test(request.url)) request.url = '/book.html'
    next()
  }
  return {
    name: 'vento-guest-menu',
    configureServer: (server) => {
      server.middlewares.use(rewrite)
    },
    configurePreviewServer: (server) => {
      server.middlewares.use(rewrite)
    },
  }
}

export default defineConfig({
  plugins: [
    guestMenuPage(),
    tanstackRouter({ target: 'react', autoCodeSplitting: true }),
    react(),
    tailwindcss(),
    serviceWorker(),
  ],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: { port: Number(process.env.WEB_PORT ?? 5180), strictPort: true, proxy },
  preview: { port: Number(process.env.WEB_PORT ?? 5180), strictPort: true, proxy },
  build: {
    rollupOptions: {
      // The app, and the guest menu (brick 2b) and the booking site (Stage 4 brick 1) as their own
      // entries so they never load the app.
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        menu: fileURLToPath(new URL('./menu.html', import.meta.url)),
        book: fileURLToPath(new URL('./book.html', import.meta.url)),
      },
      output: {
        // Libraries that change rarely get their own files: phones keep them cached when the app
        // updates, and no single file outgrows its budget (apps/web/bundle-budget.json).
        manualChunks: (id) => {
          if (/node_modules\/.*(better-auth|@better-fetch|nanostores)/.test(id)) return 'auth'
          if (/node_modules\/.*\/(react|react-dom|scheduler)\//.test(id)) return 'react'
          // The back office's API contracts (ledger, bills, city ledger, matching, finance
          // settings) in their own file: it still loads with the first page, but @vento/shared no
          // longer outgrows the largest-file budget as Stage 5 adds modules.
          if (
            /packages\/shared\/src\/contracts\/(ledger|payables|corporate|matching|finance|paystack)\.ts$/.test(
              id,
            )
          )
            return 'contracts-money'
          // The offline code runs before the first render; kept in one small file so the bundler
          // doesn't fold it into a route and make the first page load that whole route.
          if (/\/src\/offline\/(connection|saved-data|store|unreachable)\.ts$/.test(id))
            return 'offline'
          return undefined
        },
      },
    },
  },
})
