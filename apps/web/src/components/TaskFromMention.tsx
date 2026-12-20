import { CheckSquare } from 'lucide-react';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { t } from '../i18n';
import { openTaskComposer } from '../lib/taskComposer';
import { Floating } from './database/Floating';

/* Aufgaben aus @Erwähnungen: Menü am Personen-Chip und Quelle als Kontext (Aufgaben-Fenster). */

/** Wo eine Erwähnung steht: Seite, Canvas oder Eintrag, dazu der Workspace für die Aufgabe. */
export type MentionSource = {
  sourceId: string;
  workspaceId: string;
  title: string;
  icon?: string | null;
  kind?: string;
};

const SourceContext = createContext<MentionSource | null>(null);

/** Personen-Chips darunter bieten „Aufgabe anlegen“ an. */
export function MentionSourceProvider({
  value,
  children,
}: {
  value: MentionSource | null;
  children: ReactNode;
}) {
  return <SourceContext.Provider value={value}>{children}</SourceContext.Provider>;
}

export const useMentionSource = () => useContext(SourceContext);

/** Vorschlag für den Aufgabennamen: Text ohne „@Name“ der Person, gekürzt. */
export function taskTitle(text: string, name?: string) {
  let s = text;
  if (name) s = s.split(`@${name}`).join(' ');
  s = s
    .replace(/\s+/g, ' ')
    .replace(/^[\s,:;.\-–]+/, '')
    .trim();
  if (s.length > 120) s = `${s.slice(0, 117).trimEnd()}…`;
  return s ? s[0]!.toUpperCase() + s.slice(1) : '';
}

/** Aufgaben-Fenster mit Quelle, Name und zuständiger Person öffnen. */
export function openTaskFrom(
  source: MentionSource,
  title: string,
  assignee?: { id: string } | null,
) {
  openTaskComposer({
    workspaceId: source.workspaceId,
    title,
    assignees: assignee ? [assignee.id] : [],
    source: { id: source.sourceId, title: source.title, icon: source.icon, kind: source.kind },
  });
}

/**
 * Personen-Chip mit Menü „Aufgabe für … anlegen“, sofern eine Quelle bekannt ist.
 * text: Umgebender Text (Absatz, Kommentar) als Vorschlag für den Namen.
 */
export function PersonChipMenu({
  person,
  text,
  children,
}: {
  person: { id: string; name: string };
  text?: string;
  children: ReactNode;
}) {
  const source = useMentionSource();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  if (!source) return <>{children}</>;
  return (
    <>
      <span
        className="mention-act"
        role="button"
        tabIndex={0}
        aria-haspopup="menu"
        onClick={(e) => {
          e.stopPropagation();
          setAnchor(e.currentTarget);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setAnchor(e.currentTarget);
          }
        }}
      >
        {children}
      </span>
      {anchor && (
        <Floating anchor={anchor} onClose={() => setAnchor(null)} width={280} className="menu-pop">
          <div className="pop-label">{person.name}</div>
          <button
            type="button"
            className="item"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setAnchor(null);
              openTaskFrom(source, taskTitle(text ?? '', person.name), person);
            }}
          >
            <CheckSquare size={15} aria-hidden />
            {t.inbox.asTask}
          </button>
        </Floating>
      )}
    </>
  );
}
