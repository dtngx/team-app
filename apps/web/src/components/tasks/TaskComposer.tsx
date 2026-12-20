import type { CreateTaskInput } from '@team-app/shared';
import { weekOf } from '@team-app/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ChevronUp, ListChecks, Maximize2, Minimize2, Minus, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import '../../styles/task-composer.css';
import { t } from '../../i18n';
import { api, errorText } from '../../lib/api';
import { choicesOf } from '../../lib/dbview';
import { useDatabase, usePeople, useRowTitles } from '../../lib/database';
import { PageIcon } from '../../lib/icons';
import { MOD } from '../../lib/keys';
import { useMe } from '../../lib/queries';
import {
  closeTaskComposer,
  resetTaskText,
  setComposerView,
  updateTaskDraft,
  useTaskComposer,
  type TaskCreated,
  type TaskDraft,
} from '../../lib/taskComposer';
import { toast } from '../../lib/toast';
import { DuePill, PeoplePill, PrioPill, ProjectPill, StatusPill, WeekPill } from './TaskPills';

const CREATE_MORE = 'aufgabe-weitere';

/** Aufgaben-Modul eines Workspaces (gleicher Schlüssel wie die Seite Aufgaben). */
export const useTaskModule = (ws: string | undefined) =>
  useQuery({
    queryKey: ['module', ws ?? '', 'aufgaben'],
    queryFn: () => api<{ id: string }>(`/api/workspaces/${ws}/modules/aufgaben`),
    enabled: Boolean(ws),
    staleTime: Infinity,
  });

/** Felder, Personen und Projekte für die Pillen einer Aufgabe. */
export function useTaskOptions(databaseId: string | undefined) {
  const { data: d } = useDatabase(databaseId);
  const { data: people = [] } = usePeople(databaseId ?? '');
  const field = (k: string) => d?.fields.find((f) => f.key === k);
  const projectDb = field('projekt')?.options.databaseId;
  const { data: projects = [] } = useRowTitles(projectDb);
  return {
    d,
    people,
    projects,
    status: field('status') ? choicesOf(field('status')!) : [],
    prio: field('prioritaet') ? choicesOf(field('prioritaet')!) : [],
  };
}

export function useCreateTaskRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ ws, input }: { ws: string; input: CreateTaskInput }) =>
      api<{ id: string; databaseId: string }>(`/api/workspaces/${ws}/tasks`, {
        method: 'POST',
        body: input,
      }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['database', r.databaseId] });
      void qc.invalidateQueries({ queryKey: ['backlinks'] });
    },
  });
}

const toInput = (d: TaskDraft): CreateTaskInput => ({
  title: d.title.trim(),
  description: d.description.trim() || undefined,
  status: d.status,
  prio: d.prio,
  assigneeIds: d.assignees,
  due: d.due,
  kw: d.kw ?? undefined,
  projectId: d.projectId,
  parentId: d.parentId,
  sourceId: d.source?.id ?? null,
});

/**
 * Aufgaben-Fenster unten rechts: gleiche Oberfläche für jede neue Aufgabe.
 * Bleibt beim Wechsel zwischen Seiten offen; Escape verkleinert es nur.
 */
export function TaskComposerHost() {
  const s = useTaskComposer();
  if (!s) return null;
  return <TaskComposer key={s.seq} />;
}

function TaskComposer() {
  const s = useTaskComposer()!;
  const { draft, minimized, expanded } = s;
  const { data: me } = useMe();
  const navigate = useNavigate();
  const { data: mod } = useTaskModule(draft.workspaceId);
  const o = useTaskOptions(mod?.id);
  const create = useCreateTaskRequest();
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const descRef = useRef<HTMLTextAreaElement>(null);
  const more = localStorage.getItem(CREATE_MORE) === '1';
  const set = (patch: Partial<TaskDraft>) => updateTaskDraft(patch);
  const workspaces = me?.workspaces ?? [];
  const wsName = workspaces.find((w) => w.id === draft.workspaceId)?.name;

  useEffect(() => {
    if (!minimized) titleRef.current?.focus();
  }, [minimized]);
  // Höhe der Textfelder an den Inhalt anpassen.
  useEffect(() => {
    for (const el of [titleRef.current, descRef.current]) {
      if (!el) continue;
      el.style.height = '0';
      el.style.height = `${el.scrollHeight}px`;
    }
  }, [draft.title, draft.description, minimized, expanded]);

  const canSave = Boolean(draft.title.trim()) && !create.isPending && Boolean(mod);
  const save = () => {
    if (!canSave) return;
    const onCreated = s.onCreated;
    const title = draft.title.trim();
    create.mutate(
      { ws: draft.workspaceId, input: toInput(draft) },
      {
        onSuccess: (r) => {
          const task: TaskCreated = { ...r, title };
          onCreated?.(task);
          toast(t.taskComposer.created, {
            label: t.taskComposer.open,
            run: () =>
              navigate({
                to: '/w/$id/seite/$pageId',
                params: { id: draft.workspaceId, pageId: r.id },
              }),
          });
          if (localStorage.getItem(CREATE_MORE) === '1') {
            resetTaskText();
          } else closeTaskComposer();
        },
        onError: (e) => toast(errorText(e)),
      },
    );
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      save();
    } else if (
      e.key === 'Escape' &&
      !e.defaultPrevented &&
      // Escape in einem Menü der Pillen schließt nur das Menü.
      !(e.target as HTMLElement).closest('.floating')
    ) {
      e.preventDefault();
      setComposerView({ minimized: true });
    }
  };

  if (minimized) {
    return (
      <div className="tc tc-min" role="dialog" aria-label={t.taskComposer.title}>
        <button
          type="button"
          className="tc-min-open"
          onClick={() => setComposerView({ minimized: false })}
          title={t.taskComposer.restore}
        >
          <ListChecks size={14} aria-hidden />
          <span className="tc-min-label">{t.taskComposer.title}</span>
          <span className="tc-min-text">{draft.title || t.taskComposer.titlePlaceholder}</span>
          <ChevronUp size={14} aria-hidden />
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={closeTaskComposer}
          title={t.taskComposer.discard}
          aria-label={t.taskComposer.discard}
        >
          <X />
        </button>
      </div>
    );
  }

  const autoWeek = draft.due ? weekOf(draft.due) : undefined;
  return (
    <div
      className={`tc${expanded ? ' tc-wide' : ''}`}
      role="dialog"
      aria-label={t.taskComposer.title}
      onKeyDown={onKey}
    >
      <div className="tc-head">
        <button
          type="button"
          className="icon-btn"
          onClick={() => setComposerView({ expanded: !expanded })}
          title={expanded ? t.taskComposer.shrink : t.taskComposer.expand}
          aria-label={expanded ? t.taskComposer.shrink : t.taskComposer.expand}
        >
          {expanded ? <Minimize2 /> : <Maximize2 />}
        </button>
        <span className="tc-kicker">
          {s.origin === 'checklist' ? t.taskComposer.fromChecklist : t.taskComposer.title}
        </span>
        <span className="tc-grow" />
        {(draft.title || draft.description) && (
          <button
            type="button"
            className="btn ghost sm"
            onClick={() => (set({ title: '', description: '' }), titleRef.current?.focus())}
          >
            {t.taskComposer.clear}
          </button>
        )}
        <button
          type="button"
          className="icon-btn"
          onClick={() => setComposerView({ minimized: true })}
          title={`${t.taskComposer.minimize} (Esc)`}
          aria-label={t.taskComposer.minimize}
        >
          <Minus />
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={closeTaskComposer}
          title={t.taskComposer.discard}
          aria-label={t.taskComposer.discard}
        >
          <X />
        </button>
      </div>
      <textarea
        ref={titleRef}
        className="tc-title"
        rows={1}
        value={draft.title}
        maxLength={200}
        placeholder={t.taskComposer.titlePlaceholder}
        aria-label={t.taskComposer.name}
        onChange={(e) => set({ title: e.target.value.replace(/\n/g, ' ') })}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
            e.preventDefault();
            save();
          } else if (e.key === 'Enter' && e.shiftKey) {
            e.preventDefault();
            descRef.current?.focus();
          }
        }}
      />
      <textarea
        ref={descRef}
        className="tc-desc"
        rows={2}
        value={draft.description}
        maxLength={10_000}
        placeholder={t.taskComposer.descPlaceholder}
        aria-label={t.taskComposer.desc}
        onChange={(e) => set({ description: e.target.value })}
      />
      {draft.source && (
        <div className="tc-source">
          <span className="tc-source-k">{t.taskComposer.source}</span>
          <span className="tc-source-v">
            <PageIcon icon={draft.source.icon ?? null} kind={draft.source.kind} size={13} />
            <span>{draft.source.title || t.db.untitled}</span>
          </span>
          <button
            type="button"
            className="icon-btn sm"
            onClick={() => set({ source: null })}
            title={t.taskComposer.removeSource}
            aria-label={t.taskComposer.removeSource}
          >
            <X />
          </button>
        </div>
      )}
      <div className="tc-pills">
        <StatusPill choices={o.status} value={draft.status} onChange={(v) => set({ status: v })} />
        <PrioPill choices={o.prio} value={draft.prio} onChange={(v) => set({ prio: v })} />
        <PeoplePill
          people={o.people}
          value={draft.assignees}
          onChange={(v) => set({ assignees: v })}
        />
        <DuePill value={draft.due} onChange={(v) => set({ due: v })} />
        <WeekPill value={draft.kw} auto={autoWeek} allowAuto onChange={(v) => set({ kw: v })} />
        <ProjectPill
          projects={o.projects}
          value={draft.projectId}
          onChange={(v) => set({ projectId: v })}
        />
      </div>
      <div className="tc-foot">
        <label className="tc-more">
          <input
            type="checkbox"
            className="switch"
            defaultChecked={more}
            onChange={(e) => localStorage.setItem(CREATE_MORE, e.target.checked ? '1' : '0')}
          />
          <span>{t.taskComposer.createMore}</span>
        </label>
        {workspaces.length > 1 && (
          <label className="tc-ws" title={t.taskComposer.workspace}>
            <span className="tc-ws-k">{t.taskComposer.in}</span>
            <select
              value={draft.workspaceId}
              onChange={(e) =>
                set({
                  workspaceId: e.target.value,
                  // Personen und Projekte gehören zum Workspace.
                  assignees: [],
                  projectId: null,
                  parentId: null,
                })
              }
              aria-label={t.taskComposer.workspace}
            >
              {workspaces.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {workspaces.length <= 1 && wsName && <span className="tc-ws-k">{wsName}</span>}
        <span className="tc-grow" />
        <button type="button" className="btn primary sm tc-save" onClick={save} disabled={!canSave}>
          {t.taskComposer.create}
          <kbd>{MOD}↵</kbd>
        </button>
      </div>
    </div>
  );
}
