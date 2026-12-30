import ptBR from './pt-BR.json';

/**
 * Interface translation.
 *
 * English source strings are the keys (gettext style): `tx('Settings')`.
 * A missing entry falls back to the English text, so new upstream strings
 * never render blank. Placeholders are positional: `tx('Deleted {0}', id)`.
 *
 * The language is resolved once per page load because many labels live in
 * module-level constants; `setLanguage` therefore reloads the page.
 */

export type Language = 'pt-BR' | 'en';

export const LANGUAGES: Array<{ id: Language; label: string }> = [
  { id: 'pt-BR', label: 'Português (Brasil)' },
  { id: 'en', label: 'English' },
];

export const LANGUAGE_KEY = 'openjarvis-language';

const DICTIONARIES: Record<Language, Record<string, string>> = {
  'pt-BR': ptBR,
  en: {},
};

const isLanguage = (value: unknown): value is Language =>
  value === 'pt-BR' || value === 'en';

function resolveLanguage(): Language {
  try {
    const saved = localStorage.getItem(LANGUAGE_KEY);
    if (isLanguage(saved)) return saved;
  } catch {
    // Storage can be unavailable (private mode, SSR); use the default.
  }
  const fallback: unknown = import.meta.env.VITE_DEFAULT_LANGUAGE;
  return isLanguage(fallback) ? fallback : 'pt-BR';
}

const current: Language = resolveLanguage();

export const getLanguage = (): Language => current;

if (typeof document !== 'undefined' && document.documentElement) {
  document.documentElement.lang = current;
}

export function setLanguage(language: Language): void {
  if (language === current) return;
  localStorage.setItem(LANGUAGE_KEY, language);
  window.location.reload();
}

/** Translate against an explicit dictionary; exported for tests. */
export function translate(
  dictionary: Record<string, string>,
  text: string,
  args: unknown[],
): string {
  const template = dictionary[text] ?? text;
  if (args.length === 0) return template;
  // One pass, so a value that itself contains "{0}" is never substituted.
  return template.replace(/\{(\d+)\}/g, (match, index) => {
    const value = args[Number(index)];
    return value === undefined ? match : String(value);
  });
}

export function tx(text: string, ...args: unknown[]): string {
  return translate(DICTIONARIES[current], text, args);
}

/** Hour of day: 24-hour clock in Portuguese, AM/PM in English. */
export function hourLabel(hour: number, withMinutes = false): string {
  if (current === 'pt-BR') return `${String(hour).padStart(2, '0')}:00`;
  const minutes = withMinutes ? ':00' : '';
  return `${hour % 12 || 12}${minutes} ${hour < 12 ? 'AM' : 'PM'}`;
}
