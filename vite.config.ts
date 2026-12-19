import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

function formatBuildTimePtBr(date: Date): string {
  const parts = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${pick('day')}/${pick('month')}/${pick('year')} ${pick('hour')}:${pick('minute')}`;
}

export default defineConfig(({command}) => {
  const pkgRaw = fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf-8');
  const pkg = JSON.parse(pkgRaw) as {version?: string};
  const appVersion = process.env.VITE_APP_VERSION || pkg.version || '1.2.0';
  const buildDate = process.env.VITE_BUILD_TIME ? new Date(process.env.VITE_BUILD_TIME) : new Date();
  const buildTimeIso = Number.isNaN(buildDate.getTime())
    ? new Date().toISOString()
    : buildDate.toISOString();
  const buildTimeBr = formatBuildTimePtBr(
    Number.isNaN(buildDate.getTime()) ? new Date() : buildDate
  );

  return {
    base: command === 'build' ? './' : '/',
    define: {
      __APP_VERSION__: JSON.stringify(appVersion),
      __APP_BUILD_TIME_ISO__: JSON.stringify(buildTimeIso),
      __APP_BUILD_TIME_BR__: JSON.stringify(buildTimeBr),
    },
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
