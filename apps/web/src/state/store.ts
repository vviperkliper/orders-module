import { useSyncExternalStore } from 'react';

/**
 * Tiny persisted store (localStorage) for client-only state: the cart and the email the
 * customer last used. No server session exists in this assessment (no auth).
 */
export function createPersistedStore<T>(key: string, initial: T) {
  const listeners = new Set<() => void>();
  let value: T = read();

  function read(): T {
    try {
      const raw = localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : initial;
    } catch {
      return initial;
    }
  }

  function set(next: T | ((prev: T) => T)) {
    value = typeof next === 'function' ? (next as (prev: T) => T)(value) : next;
    localStorage.setItem(key, JSON.stringify(value));
    listeners.forEach((l) => l());
  }

  // Keep tabs in sync
  window.addEventListener('storage', (e) => {
    if (e.key === key) {
      value = read();
      listeners.forEach((l) => l());
    }
  });

  const subscribe = (l: () => void) => {
    listeners.add(l);
    return () => listeners.delete(l);
  };

  return {
    get: () => value,
    set,
    use: () => useSyncExternalStore(subscribe, () => value),
  };
}

export interface CartLine {
  productId: string;
  quantity: number;
}

export const cartStore = createPersistedStore<CartLine[]>('fena.cart', []);
export const emailStore = createPersistedStore<string>('fena.email', '');

export const cart = {
  add(productId: string, quantity = 1) {
    cartStore.set((lines) => {
      const existing = lines.find((l) => l.productId === productId);
      return existing
        ? lines.map((l) =>
            l.productId === productId
              ? { ...l, quantity: Math.min(l.quantity + quantity, 100) }
              : l,
          )
        : [...lines, { productId, quantity }];
    });
  },
  setQuantity(productId: string, quantity: number) {
    cartStore.set((lines) =>
      quantity <= 0
        ? lines.filter((l) => l.productId !== productId)
        : lines.map((l) =>
            l.productId === productId ? { ...l, quantity: Math.min(quantity, 100) } : l,
          ),
    );
  },
  clear() {
    cartStore.set([]);
  },
};
