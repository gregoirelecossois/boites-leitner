// Petites préférences locales ; le stockage peut être refusé (page intégrée, navigation privée).
const mem = new Map<string, string>();
export const prefs = {
  get(k: string): string | null {
    try {
      return localStorage.getItem(k);
    } catch {
      return mem.get(k) ?? null;
    }
  },
  set(k: string, v: string) {
    mem.set(k, v);
    try {
      localStorage.setItem(k, v);
    } catch {
      /* ignoré */
    }
  },
};
