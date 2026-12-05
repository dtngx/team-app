import react from '@vitejs/plugin-react';
import { cpSync, createReadStream, existsSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, normalize } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/**
 * Schriften des Canvas (Excalidraw) selbst ausliefern statt vom CDN: unter /excalidraw/fonts.
 * Xiaolai (chinesische Schrift, 13 MB) bleibt weg.
 */
function excalidrawFonts(): Plugin {
  // Einstieg: …/dist/prod/index.js; die Schriften liegen daneben.
  const entry = createRequire(import.meta.url).resolve('@excalidraw/excalidraw');
  const src = join(dirname(entry), 'fonts');
  const families = readdirSync(src).filter((f) => f !== 'Xiaolai');
  let outDir = 'dist';
  return {
    name: 'excalidraw-fonts',
    configResolved: (c) => void (outDir = c.build.outDir),
    configureServer(server) {
      server.middlewares.use('/excalidraw/fonts', (req, res, next) => {
        const file = normalize(join(src, decodeURIComponent((req.url ?? '').split('?')[0]!)));
        if (!file.startsWith(src) || !existsSync(file)) return next();
        res.setHeader('Content-Type', 'font/woff2');
        createReadStream(file).pipe(res);
      });
    },
    closeBundle() {
      for (const f of families) {
        cpSync(join(src, f), join(outDir, 'excalidraw/fonts', f), { recursive: true });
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
