import type { TaskFromMentionInput } from '@team-app/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { CheckSquare } from 'lucide-react';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { t } from '../i18n';
import { api, errorText } from '../lib/api';
import { usePeople } from '../lib/database';
import { PageIcon } from '../lib/icons';
import { useMe } from '../lib/queries';
import { toast } from '../lib/toast';
import { avatarColor, initials } from '../lib/workspace';
import { Floating } from './database/Floating';
import { Dialog } from './Dialog';

/* Aufgaben aus @Erwähnungen: Dialog, Menü am Personen-Chip und Quelle als Kontext. */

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

export function useCreateTask(workspaceId: string) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  return useMutation({
    mutationFn: (input: TaskFromMentionInput) =>
      api<{ id: string; databaseId: string }>(`/api/workspaces/${workspaceId}/tasks`, {
        method: 'POST',
        body: input,
      }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['database', r.databaseId] });
      void qc.invalidateQueries({ queryKey: ['backlinks'] });
      toast(t.taskFromMention.created, {
        label: t.taskFromMention.open,
        run: () =>
          navigate({ to: '/w/$id/seite/$pageId', params: { id: workspaceId, pageId: r.id } }),
      });
    },
    onError: (e) => toast(errorText(e)),
  });
}

/** Dialog: Name, Zuständig, Fällig; Quelle wird mitgegeben. */
export function TaskDialog({
  source,
  title: initialTitle,
  assignee,
  onClose,
}: {
  source: MentionSource;
  title: string;
  assignee?: { id: string; name: string } | null;
  onClose: () => void;
}) {
  const { data: me } = useMe();
  // Gleicher Schlüssel wie die Seite Aufgaben (moduleQuery), ohne deren Import (Zyklus).
  const { data: mod } = useQuery({
    queryKey: ['module', source.workspaceId, 'aufgaben'],
    queryFn: () => api<{ id: string }>(`/api/workspaces/${source.workspaceId}/modules/aufgaben`),
    staleTime: Infinity,
  });
  const { data: people = [], isSuccess } = usePeople(mod?.id ?? '');
  const [title, setTitle] = useState(initialTitle);
  const [who, setWho] = useState<string | null>(assignee?.id ?? null);
  const [due, setDue] = useState('');
  const create = useCreateTask(source.workspaceId);
  const wsName = me?.workspaces.find((w) => w.id === source.workspaceId)?.name;
  // Erwähnte Person ohne Zugriff auf die Aufgaben (z. B. anderes Büro).
  const missing = isSuccess && who && !people.some((p) => p.id === who);
  const save = () => {
    if (!title.trim() || missing || create.isPending) return;
    create.mutate(
      { title: title.trim(), assigneeId: who, due: due || null, sourceId: source.sourceId },
      { onSuccess: onClose },
    );
  };
  return (
    <Dialog
      title={t.taskFromMention.title}
      onClose={onClose}
      foot={
        <>
          <button className="btn ghost sm" onClick={onClose}>
            {t.taskFromMention.cancel}
          </button>
          <button
            className="btn primary sm"
            onClick={save}
            disabled={!title.trim() || Boolean(missing) || create.isPending}
          >
            {t.taskFromMention.create}
          </button>
        </>
      }
    >
      <div className="cal-form task-form">
        <textarea
          className="cal-title-input task-title"
          rows={2}
          value={title}
          placeholder={t.taskFromMention.namePlaceholder}
          aria-label={t.taskFromMention.name}
          autoFocus
          maxLength={200}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              save();
            }
          }}
        />
        <div className="cal-row">
          <span className="cal-k">{t.taskFromMention.assignee}</span>
          <div className="task-who">
            {who && (
              <span className="av sm" style={{ background: avatarColor(who) }} aria-hidden>
                {initials(people.find((p) => p.id === who)?.name ?? '')}
              </span>
            )}
            <select
              className="select"
              value={who ?? ''}
              onChange={(e) => setWho(e.target.value || null)}
              aria-label={t.taskFromMention.assignee}
            >
              <option value="">{t.taskFromMention.nobody}</option>
              {missing && <option value={who}>{assignee?.name ?? '–'}</option>}
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        </div>
        {missing && (
          <p className="task-note" role="alert">
            {t.taskFromMention.notMember(assignee?.name ?? '–')}
          </p>
        )}
        <div className="cal-row">
          <span className="cal-k">{t.taskFromMention.due}</span>
          <input
            type="date"
            className="input task-due"
            value={due}
            onChange={(e) => setDue(e.target.value)}
          />
        </div>
        <div className="cal-row">
          <span className="cal-k">{t.taskFromMention.source}</span>
          <span className="task-source">
            <PageIcon icon={source.icon ?? null} kind={source.kind} size={14} />
            <span>{source.title || t.db.untitled}</span>
          </span>
        </div>
        {wsName && (
          <div className="cal-row">
            <span className="cal-k">{t.taskFromMention.workspace}</span>
            <span className="task-ws">{wsName}</span>
          </div>
        )}
      </div>
    </Dialog>
  );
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
  const [dialog, setDialog] = useState(false);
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
              setDialog(true);
            }}
          >
            <CheckSquare size={15} aria-hidden />
            {t.inbox.asTask}
          </button>
        </Floating>
      )}
      {dialog && (
        <TaskDialog
          source={source}
          title={taskTitle(text ?? '', person.name)}
          assignee={person}
          onClose={() => setDialog(false)}
        />
      )}
    </>
  );
}
