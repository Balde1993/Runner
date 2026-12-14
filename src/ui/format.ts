import { CATEGORIES, type Category } from '@shared/rules';

export { euro, parseEuro } from '@shared/rules';

export const categoryLabel = (c: Category) => CATEGORIES.find((x) => x.id === c)?.label ?? c;

const pad = (n: number) => String(n).padStart(2, '0');
const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** "oggi 18:30", "domani 12:00", "lun 16 dic 09:00". */
export function when(ms: number): string {
  const d = new Date(ms);
  const now = new Date();
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (sameDay(d, now)) return `oggi ${time}`;
  const tomorrow = new Date(now.getTime() + 86_400_000);
  if (sameDay(d, tomorrow)) return `domani ${time}`;
  return `${d.toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'short' })} ${time}`;
}

/** "tra 25 min", "tra 3 h", "scaduto". */
export function fromNow(ms: number): string {
  const diff = ms - Date.now();
  if (diff <= 0) return 'scaduto';
  const min = Math.round(diff / 60_000);
  if (min < 60) return `tra ${min} min`;
  const h = Math.round(min / 60);
  return h < 48 ? `tra ${h} h` : `tra ${Math.round(h / 24)} giorni`;
}

/** "Iscritto da dicembre 2026". */
export const since = (ms: number) => `Iscritto da ${new Date(ms).toLocaleDateString('it-IT', { month: 'long', year: 'numeric' })}`;
