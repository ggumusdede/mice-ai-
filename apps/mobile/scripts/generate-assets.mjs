// M-1: store icons + splash screens from apps/mobile/assets/*.png (placeholders drawn from the PWA icon apps/web/public/icon.svg).
// Final artwork: replace the five source files (see docs/13-mobil-uygulama.md "Görseller") and run `npm run assets -w apps/mobile`.
// Uses the official @capacitor/assets generator (needs network once for its sharp binary), then `cap sync`.
import { spawnSync } from 'node:child_process';

const args = [
  '--yes', '@capacitor/assets@4.0.0', 'generate', '--ios', '--android',
  '--iconBackgroundColor', '#1d3f8f', '--iconBackgroundColorDark', '#1d3f8f',
  '--splashBackgroundColor', '#f2f2f7', '--splashBackgroundColorDark', '#000000',
];
const r = spawnSync('npx', args, { stdio: 'inherit', cwd: new URL('..', import.meta.url).pathname });
process.exit(r.status ?? 1);
