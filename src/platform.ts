const memoryStore = new Map<string, string>();

export async function loadSavedValue(key: string): Promise<string | null> {
  try {
    const pfStorage = window.pillowfort?.storage;
    if (pfStorage && typeof pfStorage.get === 'function') {
      const result = await Promise.race([
        pfStorage.get<string | null>(key, null),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 400)),
      ]);
      if (typeof result === 'string') return result;
    }
  } catch {
    // Ignore storage errors in restricted contexts
  }

  try {
    if (typeof window.localStorage !== 'undefined') {
      return window.localStorage.getItem(key);
    }
  } catch {
    // Sandboxed iframe fallback
  }

  return memoryStore.get(key) ?? null;
}

export function saveValue(key: string, value: string): void {
  memoryStore.set(key, value);

  try {
    const pfStorage = window.pillowfort?.storage;
    if (pfStorage && typeof pfStorage.set === 'function') {
      void pfStorage.set(key, value).catch(() => {
        // Ignore storage errors
      });
      return;
    }
  } catch {
    // Ignore storage errors
  }

  try {
    if (typeof window.localStorage !== 'undefined') {
      window.localStorage.setItem(key, value);
    }
  } catch {
    // Ignore sandboxed iframe SecurityError
  }
}
