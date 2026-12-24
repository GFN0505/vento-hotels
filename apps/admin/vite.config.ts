import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The Vento admin (decision 0050): its own app on its own port, admin.ventohotels.com in
// production. In development Vite forwards the admin's sign-in and procedures to the API, so its
// cookies are first-party; the hotel app's /rpc and /api/auth are deliberately not forwarded.
const apiTarget = process.env.VITE_API_PROXY ?? `http://localhost:${process.env.API_PORT ?? 3010}`
const proxy = {
  '/api/admin-auth': { target: apiTarget, changeOrigin: false },
  '/admin-rpc': { target: apiTarget, changeOrigin: false },
}
const port = Number(process.env.ADMIN_PORT ?? 5181)

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    // `@admin/` is this app; `@/` is the hotel app's source, for its design tokens and UI kit
    // (buttons, fields, dialogs). The hotel app never imports from here.
    alias: {
      '@admin': fileURLToPath(new URL('./src', import.meta.url)),
      '@': fileURLToPath(new URL('../web/src', import.meta.url)),
    },
    dedupe: ['react', 'react-dom'],
  },
  server: { port, strictPort: true, proxy },
  preview: { port, strictPort: true, proxy },
})
