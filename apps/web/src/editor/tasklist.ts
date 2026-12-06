import { isChangeOrigin } from '@tiptap/extension-collaboration';
import { TaskList } from '@tiptap/extension-list';
import type { Node as PmNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type Transaction } from '@tiptap/pm/state';
import { t } from '../i18n';

export type ProgressStyle = 'bar' | 'ring' | null;
export type CheckShape = 'box' | 'circle';

const LISTS = new Set(['bulletList', 'orderedList', 'taskList']);

/**
 * Direkt aufeinanderfolgende Listen gleicher Art zu einer zusammenführen.
 * Sonst zählt die Fortschrittsanzeige nur die erste Teil-Liste, und die Liste lässt sich
 * nicht als Ganzes verschieben. Nur für eigene Änderungen, damit bei gleichzeitiger
 * Bearbeitung nicht beide Seiten dasselbe zusammenführen.
 */
export function joinAdjacentLists(doc: PmNode, tr: Transaction) {
  const joins: number[] = [];
  const scan = (parent: PmNode, start: number) => {
    let prev: PmNode | null = null;
    parent.forEach((child, offset) => {
      if (prev && LISTS.has(child.type.name) && prev.type === child.type) {
        joins.push(start + offset);
      }
      prev = child;
    });
  };
  scan(doc, 0);
  doc.descendants((node, pos) => {
    if (node.isTextblock || node.isAtom) return false;
    scan(node, pos + 1);
    return true;
  });
  // Von hinten, damit die Positionen davor gültig bleiben.
  for (const at of joins.sort((a, b) => b - a)) tr.join(at);
  return joins.length > 0;
}

/** Erledigte und alle Punkte einer Checkliste (auch eingerückte). */
export function taskCounts(list: PmNode) {
  let done = 0;
  let total = 0;
  list.descendants((n) => {
    if (n.type.name === 'taskItem') {
      total++;
      if (n.attrs.checked) done++;
    }
    return true;
  });
  return { done, total };
}

const SVG = 'http://www.w3.org/2000/svg';
const R = 8;
const C = 2 * Math.PI * R;

/**
 * Checkliste mit optionaler Fortschrittsanzeige (Balken oder Ring) über den Punkten.
 * Die Wahl steht im Attribut `progress`, damit alle dieselbe Anzeige sehen.
 */
export const TaskListProgress = TaskList.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      progress: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-progress') || null,
        renderHTML: (a) => (a.progress ? { 'data-progress': a.progress } : {}),
      },
      shape: {
        default: 'box',
        parseHTML: (el) => (el.getAttribute('data-shape') === 'circle' ? 'circle' : 'box'),
        renderHTML: (a) => (a.shape === 'circle' ? { 'data-shape': 'circle' } : {}),
      },
    };
  },

  addProseMirrorPlugins() {
    return [
      ...(this.parent?.() ?? []),
      new Plugin({
        key: new PluginKey('joinAdjacentLists'),
        appendTransaction: (trs, _old, state) => {
          if (!trs.some((tr) => tr.docChanged && !isChangeOrigin(tr))) return null;
          const tr = state.tr;
          return joinAdjacentLists(state.doc, tr) ? tr : null;
        },
      }),
    ];
  },

  addNodeView() {
    return ({ node, HTMLAttributes }) => {
      const dom = document.createElement('div');
      dom.className = 'task-list-wrap';
      const head = document.createElement('div');
      head.className = 'task-progress';
      head.contentEditable = 'false';
      const ul = document.createElement('ul');
      for (const [k, v] of Object.entries(HTMLAttributes)) {
        if (v !== null && v !== undefined && v !== false) ul.setAttribute(k, String(v));
      }
      ul.setAttribute('data-type', 'taskList');
      dom.append(head, ul);

      // Ring als SVG, Balken als zwei Flächen; Text daneben.
      const ring = document.createElementNS(SVG, 'svg');
      ring.setAttribute('viewBox', '0 0 20 20');
      ring.setAttribute('class', 'tp-ring');
      const track = document.createElementNS(SVG, 'circle');
      const arc = document.createElementNS(SVG, 'circle');
      for (const c of [track, arc]) {
        c.setAttribute('cx', '10');
        c.setAttribute('cy', '10');
        c.setAttribute('r', String(R));
        ring.append(c);
      }
      track.setAttribute('class', 'tp-track');
      arc.setAttribute('class', 'tp-arc');
      arc.setAttribute('stroke-dasharray', String(C));
      const bar = document.createElement('div');
      bar.className = 'tp-bar';
      const fill = document.createElement('div');
      fill.className = 'tp-fill';
      bar.append(fill);
      const label = document.createElement('span');
      label.className = 'tp-label';

      const render = (n: PmNode) => {
        if (n.attrs.shape === 'circle') ul.setAttribute('data-shape', 'circle');
        else ul.removeAttribute('data-shape');
        const style = n.attrs.progress as ProgressStyle;
        dom.classList.toggle('has-progress', !!style);
        head.replaceChildren();
        if (!style) return;
        const { done, total } = taskCounts(n);
        const ratio = total ? done / total : 0;
        const pct = Math.round(ratio * 100);
        head.dataset.style = style;
        head.dataset.complete = String(total > 0 && done === total);
        label.textContent = t.wiki.progress.label(done, total, pct);
        if (style === 'ring') {
          arc.setAttribute('stroke-dashoffset', String(C * (1 - ratio)));
          arc.style.opacity = ratio ? '1' : '0';
          head.append(ring, label);
        } else {
          fill.style.width = `${pct}%`;
          head.append(label, bar);
        }
      };
      render(node);

      return {
        dom,
        contentDOM: ul,
        update: (n) => {
          if (n.type !== node.type) return false;
          render(n);
          return true;
        },
        ignoreMutation: (m) =>
          m.type !== 'selection' && (head === m.target || head.contains(m.target as Node)),
      };
    };
  },
});
