import { useSyncExternalStore } from 'react';

export type ConfirmRequest = {
  title: string;
  text: string;
  /** Beschriftung der bestätigenden Schaltfläche, z. B. „Löschen“. */
  confirm: string;
  danger?: boolean;
};
type Pending = ConfirmRequest & { resolve: (ok: boolean) => void };

let pending: Pending | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/**
 * Rückfrage vor Schritten, die sich nicht rückgängig machen lassen (Nielsen: Fehler vermeiden).
 * Liefert true, wenn bestätigt. Was sich rückgängig machen lässt, bekommt stattdessen
 * eine Meldung mit „Rückgängig“.
 */
export function confirmAction(req: ConfirmRequest): Promise<boolean> {
  pending?.resolve(false);
  return new Promise((resolve) => {
    pending = { ...req, resolve };
    emit();
  });
}

export function settleConfirm(ok: boolean) {
  const p = pending;
  pending = null;
  emit();
  p?.resolve(ok);
}

export const useConfirm = () =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => pending,
  );
