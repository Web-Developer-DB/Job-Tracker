import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'job-tracker-offline',
      apply: 'build',
      enforce: 'post',
      generateBundle(_, bundle) {
        const assets = Object.keys(bundle).filter((name) => /\.(js|css)$/.test(name)).map((name) => '/' + name);
        const worker = readFileSync('src/sw.js', 'utf8');
        const hash = createHash('sha256').update(worker).update(JSON.stringify(assets));
        for (const file of ['index.html', 'public/manifest.webmanifest', 'public/icon.svg', 'public/offline.html']) {
          hash.update(readFileSync(file));
        }
        this.emitFile({
          type: 'asset',
          fileName: 'sw.js',
          source: `const CACHE_NAME = 'job-tracker-${hash.digest('hex').slice(0, 16)}';\n` +
            `const BUILD_ASSETS = ${JSON.stringify(assets)};\n` + worker
        });
      }
    }
  ],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: './src/tests/setup.ts',
    include: ['src/tests/**/*.test.ts', 'src/tests/**/*.test.tsx']
  }
});
