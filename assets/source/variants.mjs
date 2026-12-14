import { render, symbol } from './draw.mjs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Writes into assets/ (or the folder given). Colours: the app's brand green and accent orange (src/ui/kit.tsx).
const out = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..');
const GREEN = [0x0f, 0x7a, 0x5a], ORANGE = [0xff, 0x7a, 0x1a], WHITE = [255, 255, 255];
// The handle's holes take the background green; on Android's foreground the green background shows
// through behind them anyway. The monochrome icon is one colour only: no holes.
const sym = symbol(WHITE, ORANGE, GREEN);
render(`${out}/icon.png`, 1024, GREEN, sym, 1.05);                   // iOS / generic: full square
render(`${out}/android-icon-foreground.png`, 1024, null, sym, 0.8);   // inside the adaptive safe circle (r ≈ 313)
render(`${out}/android-icon-background.png`, 1024, GREEN, [], 1);
render(`${out}/android-icon-monochrome.png`, 1024, null, symbol(WHITE, WHITE, null), 0.8);
render(`${out}/splash-icon.png`, 1024, null, sym, 1);               // on a green splash background
render(`${out}/favicon.png`, 48, GREEN, sym, 1.05);
