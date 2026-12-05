import { useSyncExternalStore } from 'react';

export type Toast = { id: number; text: string; action?: { label: string; run: () => unknown } };

let toasts: Toast[] = [];
let next = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** Kurze Meldung unten am Bildschirm, optional mit Aktion (z. B. Rückgängig). */
export function toast(text: string, action?: Toast['action'], ms = 5000) {
  const id = next++;
  toasts = [...toasts.slice(-2), { id, text, action }];
  emit();
  setTimeout(() => dismiss(id), ms);
}

export function dismiss(id: number) {
  toasts = toasts.filter((t) => t.id !== id);
  emit();
}

export const useToasts = () =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => toasts,
  );
