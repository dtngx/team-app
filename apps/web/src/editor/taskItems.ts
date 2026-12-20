import type { TaskStateDto } from '@team-app/shared';
import type { Editor } from '@tiptap/core';
import { isChangeOrigin } from '@tiptap/extension-collaboration';
import { TaskItem, type TaskItemOptions } from '@tiptap/extension-list';
import type { Node as PmNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { t } from '../i18n';
import { api } from '../lib/api';
import { openTaskComposer, type TaskSource } from '../lib/taskComposer';
import { toast } from '../lib/toast';
import { avatarColor, initials } from '../lib/workspace';

/*
 * Checklistenpunkte als Aufgaben (wie in Macro):
 * - Jeder Punkt bietet „In Aufgabe umwandeln“ an. Das öffnet das Aufgaben-Fenster mit dem
 *   Text als Name und der Seite als Quelle; danach steht im Punkt ein Verweis auf die Aufgabe.
 * - Der Haken eines solchen Punkts ist der Stand der Aufgabe: abhaken erledigt die Aufgabe
 *   (auch im Lesemodus), und wird die Aufgabe anderswo erledigt, folgt der Haken.
 */

export type TaskItemCtx = {
  /** Workspace und Quelle für neue Aufgaben; null = keine Umwandlung (z. B. Snippets). */
  source: () => { workspaceId: string; source: TaskSource } | null;
};

type SyncState = { tasks: Map<string, TaskStateDto> };
export const taskSyncKey = new PluginKey<SyncState>('taskItemSync');
const SYNC = 'taskItemSync';

/** Aufgaben-IDs aller umgewandelten Checklistenpunkte. */
export function taskIdsIn(doc: PmNode) {
  const ids = new Set<string>();
  doc.descendants((n) => {
    if (n.type.name === 'taskItem' && n.attrs.task) ids.add(n.attrs.task as string);
    return true;
  });
  return [...ids];
}

/** Erledigt/offen aus der Aufgabe in die Haken übernehmen (ohne Rückgängig-Schritt). */
export function applyTaskStates(view: EditorView, list: TaskStateDto[]) {
  const tasks = new Map(list.map((x) => [x.id, x]));
  const tr = view.state.tr.setMeta(SYNC, { tasks }).setMeta('addToHistory', false);
  view.state.doc.descendants((n, pos) => {
    if (n.type.name !== 'taskItem' || !n.attrs.task) return true;
    const s = tasks.get(n.attrs.task as string);
    if (s && s.done !== n.attrs.checked)
      tr.setNodeMarkup(pos, undefined, { ...n.attrs, checked: s.done });
    return true;
  });
  view.dispatch(tr);
}

const setDone = (taskId: string, done: boolean) =>
  api(`/api/tasks/${taskId}/done`, { method: 'POST', body: { done } }).catch(() =>
    toast(t.taskComposer.syncFailed),
  );

const SVG = 'http://www.w3.org/2000/svg';
/** Vektor-Icon „Liste mit Plus“ (wie lucide list-plus). */
function listPlusIcon() {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  for (const d of ['M11 12H3', 'M16 6H3', 'M16 18H3', 'M18 9v6', 'M21 12h-6']) {
    const p = document.createElementNS(SVG, 'path');
    p.setAttribute('d', d);
    svg.append(p);
  }
  return svg;
}

/** Text eines Checklistenpunkts ohne eingerückte Unterpunkte. */
const itemText = (item: PmNode) => item.firstChild?.textContent.trim() ?? '';

function convert(editor: Editor, ctx: TaskItemCtx, itemPos: number) {
  const item = editor.state.doc.nodeAt(itemPos);
  const src = ctx.source();
  if (!item || item.type.name !== 'taskItem' || !src) return;
  const text = itemText(item);
  openTaskComposer({
    workspaceId: src.workspaceId,
    title: text,
    source: src.source,
    origin: 'checklist',
    onCreated: (task) => {
      if (editor.isDestroyed) return;
      // Punkt wiederfinden (die Seite kann sich inzwischen geändert haben).
      const { doc } = editor.state;
      let at: number | null = null;
      const near = doc.nodeAt(itemPos);
      if (near?.type.name === 'taskItem' && !near.attrs.task && itemText(near) === text)
        at = itemPos;
      else
        doc.descendants((n, pos) => {
          if (at !== null) return false;
          if (n.type.name === 'taskItem' && !n.attrs.task && itemText(n) === text) at = pos;
          return true;
        });
      if (at === null) return;
      const node = doc.nodeAt(at)!;
      const para = node.firstChild;
      const tr = editor.state.tr.setNodeMarkup(at, undefined, {
        ...node.attrs,
        task: task.id,
        checked: false,
      });
      if (para && para.isTextblock) {
        const mention = editor.schema.nodes.mention?.create({
          id: task.id,
          kind: 'page',
          label: task.title,
        });
        if (mention) tr.replaceWith(at + 2, at + 1 + para.nodeSize - 1, mention);
      }
      editor.view.dispatch(tr);
    },
  });
}

function metaWidget(s: TaskStateDto) {
  const el = document.createElement('span');
  el.className = 'ti-meta';
  el.contentEditable = 'false';
  if (s.due) {
    const due = document.createElement('span');
    due.className = 'ti-due';
    due.textContent = new Date(`${s.due}T12:00:00`).toLocaleDateString('de-DE', {
      day: 'numeric',
      month: 'short',
    });
    el.append(due);
  }
  for (const p of s.people.slice(0, 3)) {
    const av = document.createElement('span');
    av.className = 'av xs';
    av.style.background = avatarColor(p.id);
    av.textContent = initials(p.name);
    av.title = p.name;
    el.append(av);
  }
  return el;
}

function decorations(state: EditorState, editor: Editor, ctx: TaskItemCtx) {
  const { tasks } = taskSyncKey.getState(state)!;
  const decos: Decoration[] = [];
  const canConvert = editor.isEditable && !!ctx.source();
  state.doc.descendants((n, pos) => {
    if (n.type.name !== 'taskItem') return true;
    const para = n.firstChild;
    const end = para && para.isTextblock ? pos + 1 + para.nodeSize - 1 : null;
    const id = n.attrs.task as string | null;
    if (id) {
      decos.push(Decoration.node(pos, pos + n.nodeSize, { class: 'is-task' }));
      const s = tasks.get(id);
      if (s && end !== null && (s.due || s.people.length))
        decos.push(
          Decoration.widget(end, () => metaWidget(s), {
            side: 1,
            key: `m-${id}-${s.due}-${s.people.map((p) => p.id).join()}`,
            ignoreSelection: true,
          }),
        );
    } else if (canConvert && end !== null && itemText(n)) {
      decos.push(
        Decoration.widget(
          end,
          (_view, getPos) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'task-item-btn';
            btn.title = t.taskComposer.toTask;
            btn.setAttribute('aria-label', t.taskComposer.toTask);
            btn.contentEditable = 'false';
            btn.append(listPlusIcon());
            btn.addEventListener('mousedown', (e) => e.preventDefault());
            btn.addEventListener('click', (e) => {
              e.preventDefault();
              const at = getPos();
              if (at === undefined) return;
              const $at = editor.state.doc.resolve(at);
              // Punkt, in dessen Absatz der Knopf steht.
              for (let d = $at.depth; d > 0; d--) {
                if ($at.node(d).type.name === 'taskItem')
                  return convert(editor, ctx, $at.before(d));
              }
            });
            return btn;
          },
          { side: 1, key: `c-${pos}`, ignoreSelection: true },
        ),
      );
    }
    return true;
  });
  return DecorationSet.create(state.doc, decos);
}

/** Checklistenpunkt mit optionaler Aufgabe (Attribut `task`). */
export const LinkedTaskItem = TaskItem.extend<TaskItemOptions & { ctx: TaskItemCtx | null }>({
  addOptions() {
    return {
      ...this.parent!(),
      nested: true,
      ctx: null,
      // Lesemodus: Haken eines Aufgaben-Punkts ändert die Aufgabe, sonst nichts.
      onReadOnlyChecked: (node: PmNode, checked: boolean) => {
        const id = node.attrs.task as string | null;
        if (id) void setDone(id, checked);
        return false;
      },
    };
  },

  addAttributes() {
    return {
      ...this.parent?.(),
      task: {
        default: null,
        keepOnSplit: false,
        parseHTML: (el: HTMLElement) => el.getAttribute('data-task') || null,
        renderHTML: (a: Record<string, unknown>) => (a.task ? { 'data-task': a.task } : {}),
      },
    };
  },

  addProseMirrorPlugins() {
    const editor = this.editor;
    const ctx = this.options.ctx;
    return [
      ...(this.parent?.() ?? []),
      new Plugin<SyncState>({
        key: taskSyncKey,
        state: {
          init: () => ({ tasks: new Map() }),
          apply: (tr, prev) => (tr.getMeta(SYNC) as SyncState | undefined) ?? prev,
        },
        props: {
          decorations: (state) => (ctx ? decorations(state, editor, ctx) : DecorationSet.empty),
        },
        // Eigenes Abhaken eines Aufgaben-Punkts erledigt die Aufgabe.
        appendTransaction: (trs: readonly Transaction[], old, state) => {
          const local = trs.filter(
            (tr) => tr.docChanged && !tr.getMeta(SYNC) && !isChangeOrigin(tr),
          );
          if (!local.length) return null;
          const before = new Map<string, boolean>();
          old.doc.descendants((n) => {
            if (n.type.name === 'taskItem' && n.attrs.task)
              before.set(n.attrs.task, n.attrs.checked);
            return true;
          });
          state.doc.descendants((n) => {
            if (n.type.name !== 'taskItem' || !n.attrs.task) return true;
            const was = before.get(n.attrs.task);
            if (was !== undefined && was !== n.attrs.checked)
              void setDone(n.attrs.task, n.attrs.checked);
            return true;
          });
          return null;
        },
      }),
    ];
  },
});
