import type { PageTreeDto } from '@team-app/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { api } from './api';
import { dbKeys } from './database';
import { keys } from './pages';

/**
 * Entwürfe: Neue Seiten und Einträge, die ohne jede Bearbeitung wieder verlassen
 * werden, sollen keine leeren Einträge „Ohne Titel“ hinterlassen. Ob wirklich nichts
 * geändert wurde, entscheidet der Server (auch bei Bearbeitung durch andere).
 */
export function useDiscardDraft() {
  const qc = useQueryClient();
  return (id: string, ws: string, databaseId?: string | null) =>
    api<{ discarded: boolean }>(`/api/pages/${id}/discard`, { method: 'POST' })
      .then(({ discarded }) => {
        if (!discarded) return;
        qc.removeQueries({ queryKey: keys.page(id), exact: true });
        qc.setQueryData<PageTreeDto>(keys.tree(ws), (old) =>
          old ? { ...old, pages: old.pages.filter((p) => p.id !== id) } : old,
        );
        void qc.invalidateQueries({ queryKey: keys.tree(ws) });
        void qc.invalidateQueries({ queryKey: keys.recent(ws) });
        if (databaseId) void qc.invalidateQueries({ queryKey: dbKeys.db(databaseId), exact: true });
      })
      .catch(() => {});
}

/**
 * Beim Verlassen (Abbau der Komponente) `leave` ausführen. Im StrictMode baut React
 * Komponenten zur Probe ab und gleich wieder auf; das zählt nicht als Verlassen.
 */
export function useOnLeave(leave: () => void) {
  const fn = useRef(leave);
  fn.current = leave;
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      setTimeout(() => {
        if (!alive.current) fn.current();
      }, 0);
    };
  }, []);
}
