import react from '@vitejs/plugin-react';
import { cpSync, createReadStream, existsSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, normalize } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/**
 * Schriften des Canvas (Excalidraw) selbst ausliefern statt vom CDN: unter /excalidraw/fonts.
 * Xiaolai (chinesische Schrift, 13 MB) bleibt weg.
 * Die Schrift „Normal“ (Nunito) wird durch Inter ersetzt, die Schrift der App.
 */
function excalidrawFonts(): Plugin {
  const require = createRequire(import.meta.url);
  // Einstieg: …/dist/prod/index.js; die Schriften liegen daneben.
  const src = join(dirname(require.resolve('@excalidraw/excalidraw')), 'fonts');
  const inter = join(dirname(require.resolve('@fontsource-variable/inter')), 'files');
  const nunito = 'Nunito/Nunito-Regular-XRXI3I6Li01BKofiOc5wtlZ2di8HDIkhd';
  const swap: Record<string, string> = {
    [`${nunito}TQ3j6zbXWjgeg.woff2`]: 'inter-latin-wght-normal.woff2',
    [`${nunito}To3j6zbXWjgevT5.woff2`]: 'inter-latin-ext-wght-normal.woff2',
    [`${nunito}TA3j6zbXWjgevT5.woff2`]: 'inter-cyrillic-wght-normal.woff2',
    [`${nunito}Tk3j6zbXWjgevT5.woff2`]: 'inter-cyrillic-ext-wght-normal.woff2',
    [`${nunito}Ts3j6zbXWjgevT5.woff2`]: 'inter-vietnamese-wght-normal.woff2',
  };
  const families = readdirSync(src).filter((f) => f !== 'Xiaolai');
  let outDir = 'dist';
  return {
    name: 'excalidraw-fonts',
    configResolved: (c) => void (outDir = c.build.outDir),
    configureServer(server) {
      server.middlewares.use('/excalidraw/fonts', (req, res, next) => {
        const path = decodeURIComponent((req.url ?? '').split('?')[0]!).replace(/^\//, '');
        const file = swap[path] ? join(inter, swap[path]) : normalize(join(src, path));
        if (!(file.startsWith(src) || file.startsWith(inter)) || !existsSync(file)) return next();
        res.setHeader('Content-Type', 'font/woff2');
        createReadStream(file).pipe(res);
      });
    },
    closeBundle() {
      for (const f of families) {
        cpSync(join(src, f), join(outDir, 'excalidraw/fonts', f), { recursive: true });
      }
      for (const [to, from] of Object.entries(swap)) {
        cpSync(join(inter, from), join(outDir, 'excalidraw/fonts', to));
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), excalidrawFonts()],
  server: {
    port: 5173,
    // In der Entwicklung leitet Vite alle API-Aufrufe an den Server weiter.
    proxy: { '/api': { target: 'http://localhost:3000', ws: true } },
  },
  build: { outDir: 'dist', sourcemap: true, chunkSizeWarningLimit: 1500 },
});
