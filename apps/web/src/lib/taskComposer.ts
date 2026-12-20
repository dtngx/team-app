import { useSyncExternalStore } from 'react';

/*
 * Aufgaben-Fenster: eine Oberfläche zum Anlegen von Aufgaben, von überall
 * (Aufgaben-Seite, Checkliste, Eingang, @Erwähnung, Kopfzeile, Tastenkürzel A).
 * Liegt unten rechts über der App und bleibt beim Wechsel zwischen Seiten offen,
 * der Entwurf bleibt auch nach einem Neuladen erhalten.
 */

/** Seite, Canvas oder Eintrag, aus dem die Aufgabe entsteht. */
export type TaskSource = {
  id: string;
  title: string;
  icon?: string | null;
  kind?: string;
};

export type TaskDraft = {
  workspaceId: string;
  title: string;
  description: string;
  status: string;
  prio: string | null;
  assignees: string[];
  due: string | null;
  /** Kalenderwoche; null = automatisch (Woche der Fälligkeit bzw. aktuelle Woche). */
  kw: string | null;
  projectId: string | null;
  parentId: string | null;
  source: TaskSource | null;
};

export type TaskCreated = { id: string; databaseId: string; title: string };

type State = {
  draft: TaskDraft;
  /** Klein (nur Kopfzeile), z. B. um auf der Seite darunter nachzusehen. */
  minimized: boolean;
  /** Breiter, mittig (Vergrößern). */
  expanded: boolean;
  seq: number;
  /** Wird nach dem Anlegen aufgerufen (z. B. Checklistenpunkt in Aufgabe umwandeln). */
  onCreated?: (task: TaskCreated) => void;
  /** Kurzer Hinweis über dem Formular, woher die Aufgabe kommt. */
  origin?: 'checklist';
};

const KEY = 'aufgabe-entwurf';

export const emptyDraft = (workspaceId: string): TaskDraft => ({
  workspaceId,
  title: '',
  description: '',
  status: 'offen',
  prio: null,
  assignees: [],
  due: null,
  kw: null,
  projectId: null,
  parentId: null,
  source: null,
});

const restore = (): State | null => {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const draft = JSON.parse(raw) as TaskDraft;
    if (!draft || typeof draft.workspaceId !== 'string') return null;
    return {
      draft: { ...emptyDraft(draft.workspaceId), ...draft },
      minimized: true,
      expanded: false,
      seq: 1,
    };
  } catch {
    return null;
  }
};

let state: State | null = typeof localStorage === 'undefined' ? null : restore();
let seq = state?.seq ?? 0;
const listeners = new Set<() => void>();

const emit = () => {
  try {
    if (state) localStorage.setItem(KEY, JSON.stringify(state.draft));
    else localStorage.removeItem(KEY);
  } catch {
    /* Speicher voll oder gesperrt: Entwurf nur im Fenster */
  }
  listeners.forEach((l) => l());
};

export type OpenTask = Partial<Omit<TaskDraft, 'workspaceId'>> & {
  workspaceId: string;
  onCreated?: State['onCreated'];
  origin?: State['origin'];
};

/**
 * Aufgaben-Fenster öffnen. Ein angefangener Entwurf ohne Vorbelegung bleibt erhalten;
 * mit Vorbelegung (z. B. aus einem Checklistenpunkt) beginnt ein neuer Entwurf.
 */
export function openTaskComposer(init: OpenTask) {
  const { onCreated, origin, ...values } = init;
  const prefilled = Object.keys(values).some((k) => k !== 'workspaceId');
  const keep =
    state && !prefilled && state.draft.workspaceId === init.workspaceId && !state.onCreated;
  state = {
    draft: keep ? state!.draft : { ...emptyDraft(init.workspaceId), ...values },
    minimized: false,
    expanded: keep ? state!.expanded : false,
    seq: ++seq,
    onCreated,
    origin,
  };
  emit();
}

export function updateTaskDraft(patch: Partial<TaskDraft>) {
  if (!state) return;
  state = { ...state, draft: { ...state.draft, ...patch } };
  emit();
}

export function setComposerView(v: { minimized?: boolean; expanded?: boolean }) {
  if (!state) return;
  state = { ...state, ...v };
  emit();
}

/** Nach dem Anlegen mit „Weitere anlegen“: Eigenschaften bleiben, Text wird geleert. */
export function resetTaskText() {
  if (!state) return;
  state = {
    ...state,
    draft: { ...state.draft, title: '', description: '' },
    onCreated: undefined,
    origin: undefined,
    seq: ++seq,
  };
  emit();
}

export function closeTaskComposer() {
  state = null;
  emit();
}

export const useTaskComposer = () =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => state,
  );
