import { defineConfig, type Plugin } from 'vite';

// Сторінка бере лише власні файли й нікуди нічого не надсилає: так вона побудована, а це правило ще й забороняє таке браузеру.
// На фоновий потік, що читає DWG, воно не діє: для нього окреме правило в public/_headers.
const POLICY = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self'",
  "connect-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  "img-src 'self' data:",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const policy: Plugin = {
  name: 'policy',
  apply: 'build',
  transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: POLICY }, injectTo: 'head-prepend' }],
};

export default defineConfig({
  base: './',
  server: { port: 5260, strictPort: true },
  preview: { port: 5261, strictPort: true },
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['@mlightcad/libredwg-web'] },
  build: { target: 'es2023', assetsInlineLimit: 0, rolldownOptions: { output: { entryFileNames: 'assets/app-[hash].js' } } },
  plugins: [policy],
});
