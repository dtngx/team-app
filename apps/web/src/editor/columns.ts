import { mergeAttributes, Node } from '@tiptap/core';
import type { Node as PmNode, NodeType } from '@tiptap/pm/model';
import {
  Plugin,
  PluginKey,
  TextSelection,
  type EditorState,
  type Transaction,
} from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';

/**
 * Spalten im Seiteneditor: `columns` enthält zwei bis vier `column`, jede Spalte beliebige Blöcke.
 * Breiten stehen als Verhältnis im Attribut `width` (Standard 1 = gleich breit).
 * Alles sind normale Knoten, daher funktioniert die Echtzeit-Bearbeitung (Yjs) ohne Sonderweg.
 */

export const MAX_COLUMNS = 4;
const SIDE_ZONE = 36; // px links/rechts eines Blocks, in denen ein Ablegen Spalten bildet

export const Column = Node.create({
  name: 'column',
  content: 'block+',
  isolating: true,
  defining: true,
  addAttributes: () => ({
    width: {
      default: 1,
      parseHTML: (el) => Number(el.getAttribute('data-width')) || 1,
      renderHTML: (a) => ({ 'data-width': a.width, style: `flex-grow: ${Number(a.width) || 1}` }),
    },
  }),
  parseHTML: () => [{ tag: 'div[data-column]' }],
  renderHTML: ({ HTMLAttributes }) => [
    'div',
    mergeAttributes(HTMLAttributes, { 'data-column': '', class: 'column' }),
    0,
  ],
});

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    columns: {
      /** Spalten an der Schreibmarke einfügen (leerer Absatz wird ersetzt). */
      insertColumns: (count: number) => ReturnType;
    };
  }
}

export const Columns = Node.create({
  name: 'columns',
  group: 'block',
  // Bewusst nachsichtig („column+“): eine Spalte allein wird beim Aufräumen aufgelöst,
  // statt dass ein Zwischenstand aus der Echtzeit-Synchronisation verworfen wird.
  content: 'column+',
  isolating: true,
  parseHTML: () => [{ tag: 'div[data-columns]' }],
  renderHTML: ({ HTMLAttributes }) => [
    'div',
    mergeAttributes(HTMLAttributes, { 'data-columns': '', class: 'columns' }),
    0,
  ],
  addCommands: () => ({
    insertColumns:
      (count) =>
      ({ state, tr, dispatch }) => {
        const { column, columns, paragraph } = state.schema.nodes as Record<string, NodeType>;
        const n = Math.min(MAX_COLUMNS, Math.max(2, count));
        const node = columns!.create(
          null,
          Array.from({ length: n }, () => column!.create(null, paragraph!.create())),
        );
        const { $from } = state.selection;
        const block = $from.depth ? $from.before($from.depth) : $from.pos;
        const parent = $from.parent;
        if (!dispatch) return true;
        let at: number;
        if (parent.isTextblock && parent.content.size === 0 && $from.depth) {
          tr.replaceWith(block, block + parent.nodeSize, node);
          at = block;
        } else {
          at = $from.depth ? $from.after($from.depth) : $from.pos;
          tr.insert(at, node);
        }
        tr.setSelection(TextSelection.create(tr.doc, at + 3));
        return true;
      },
  }),
  addProseMirrorPlugins() {
    return [columnDropPlugin(), columnResizePlugin(), columnCleanupPlugin()];
  },
});

/* ------------------------------- Aufräumen -------------------------------- */

/** Spaltengruppen mit nur einer Spalte auflösen (Inhalt bleibt an Ort und Stelle). */
export function unwrapSingleColumns(tr: Transaction) {
  const found: { pos: number; node: PmNode }[] = [];
  tr.doc.descendants((node, pos) => {
    if (node.type.name === 'columns') {
      if (node.childCount <= 1) found.push({ pos, node });
      return false;
    }
    return node.isBlock;
  });
  for (const { pos, node } of found.reverse()) {
    const inner = node.firstChild?.content;
    if (inner?.size) tr.replaceWith(pos, pos + node.nodeSize, inner);
    else tr.delete(pos, pos + node.nodeSize);
  }
  return tr;
}

/** Bereich [from, to) aus dem Dokument nehmen; ist er der ganze Inhalt einer Spalte, die Spalte mit. */
export function deleteBlocks(tr: Transaction, from: number, to: number) {
  const $from = tr.doc.resolve(from);
  if (
    $from.parent.type.name === 'column' &&
    from === $from.start() &&
    to === $from.end() &&
    $from.node($from.depth - 1).childCount > 1
  ) {
    tr.delete(from - 1, to + 1);
  } else {
    tr.delete(from, to);
  }
  return unwrapSingleColumns(tr);
}

/**
 * Nach eigenem Ziehen/Ablegen oder Ausschneiden: leer gewordene Spalten entfernen und
 * Einzel-Spalten auflösen. Nur für lokale Eingaben, nie für Änderungen anderer Personen,
 * damit dieselbe Korrektur nicht doppelt ausgeführt wird.
 */
function columnCleanupPlugin() {
  return new Plugin({
    key: new PluginKey('columnCleanup'),
    appendTransaction(trs, oldState, newState) {
      const local = trs.some((t) => t.docChanged && ['drop', 'cut'].includes(t.getMeta('uiEvent')));
      if (!local || oldState.selection instanceof TextSelection) return null;
      const tr = newState.tr;
      // Spalte, aus der gezogen wurde und die nur noch einen leeren Absatz enthält.
      const $old = oldState.doc.resolve(oldState.selection.from);
      for (let d = $old.depth; d > 0; d--) {
        if ($old.node(d).type.name !== 'column') continue;
        let pos = oldState.doc.resolve($old.before(d)).pos;
        for (const t of trs) pos = t.mapping.map(pos, 1);
        const col = tr.doc.nodeAt(pos);
        const $col = pos < tr.doc.content.size ? tr.doc.resolve(pos) : null;
        if (
          col?.type.name === 'column' &&
          $col?.parent.type.name === 'columns' &&
          $col.parent.childCount > 1 &&
          col.childCount === 1 &&
          col.firstChild!.isTextblock &&
          col.firstChild!.content.size === 0
        ) {
          tr.delete(pos, pos + col.nodeSize);
        }
        break;
      }
      unwrapSingleColumns(tr);
      return tr.docChanged ? tr.setMeta('addToHistory', true) : null;
    },
  });
}

/* ---------------------- Ziehen an den Rand: Spalten ----------------------- */

type DropTarget = {
  pos: number;
  node: PmNode;
  side: 'left' | 'right';
  dom: HTMLElement;
  /** Position der Spalte, wenn das Ziel in einer Spaltengruppe liegt. */
  columnPos: number | null;
};

const dropKey = new PluginKey('columnDrop');

/** Block (direkt unter dem Dokument oder in einer Spalte) unter einem Bildschirmpunkt. */
function blockAt(view: EditorView, x: number, y: number) {
  let el = document.elementFromPoint(x, y) as HTMLElement | null;
  while (el && el !== view.dom) {
    const parent: HTMLElement | null = el.parentElement;
    if (parent === view.dom || parent?.hasAttribute('data-column')) break;
    el = parent;
  }
  if (!el || el === view.dom || !view.dom.contains(el)) return null;
  let inner: number;
  try {
    inner = view.posAtDOM(el, 0);
  } catch {
    return null;
  }
  const $p = view.state.doc.resolve(inner);
  const candidates = [$p.pos];
  for (let d = $p.depth; d > 0; d--) candidates.push($p.before(d));
  for (const pos of candidates) {
    if (view.nodeDOM(pos) === el) {
      const node = view.state.doc.nodeAt(pos);
      if (node) return { pos, node, dom: el };
    }
  }
  return null;
}

function findDropTarget(view: EditorView, x: number, y: number): DropTarget | null {
  const dragging = view.dragging;
  if (!dragging?.move) return null;
  // Spaltengruppen nicht ineinander schachteln.
  let hasColumns = false;
  dragging.slice.content.descendants((n) => {
    if (n.type.name === 'columns' || n.type.name === 'column') hasColumns = true;
    return !hasColumns;
  });
  const box = view.dom.getBoundingClientRect();
  const probeX = Math.min(Math.max(x, box.left + 2), box.right - 2);
  const hit = blockAt(view, probeX, y);
  if (!hit) return null;
  const r = hit.dom.getBoundingClientRect();
  const side =
    x < r.left + SIDE_ZONE
      ? 'left'
      : x > r.right - Math.max(SIDE_ZONE, r.width * 0.12)
        ? 'right'
        : null;
  if (!side) return null;

  const { from, to } = view.state.selection;
  if (hit.pos >= from && hit.pos < to) return null;
  const $hit = view.state.doc.resolve(hit.pos);
  const inColumn = $hit.parent.type.name === 'column';
  if (hasColumns) return null;
  if (inColumn) {
    const group = $hit.node($hit.depth - 1);
    const groupPos = $hit.before($hit.depth - 1);
    const columnPos = $hit.before($hit.depth);
    // Ziehen innerhalb der eigenen, einzigen Spalte ergibt nichts Neues.
    const ownColumn = from > columnPos && to < columnPos + $hit.parent.nodeSize;
    if (ownColumn && $hit.parent.childCount === 1) return null;
    // Volle Gruppe: nur erlaubt, wenn dabei eine andere Spalte derselben Gruppe leer wird.
    const $from = view.state.doc.resolve(from);
    const emptiesColumn =
      $from.parent.type.name === 'column' &&
      from === $from.start() &&
      to === $from.end() &&
      $from.before($from.depth - 1) === groupPos;
    if (group.childCount >= MAX_COLUMNS && !emptiesColumn) return null;
    return { ...hit, side, columnPos };
  }
  if (hit.node.type.name === 'columns' && hit.node.childCount >= MAX_COLUMNS) return null;
  return { ...hit, side, columnPos: null };
}

function applyDrop(view: EditorView, target: DropTarget) {
  const { state } = view;
  const { column, columns } = state.schema.nodes as Record<string, NodeType>;
  const slice = view.dragging!.slice;
  const { from, to } = state.selection;
  const tr = state.tr;
  const newCol = column!.create(null, slice.content);
  if (target.columnPos !== null) {
    const col = state.doc.nodeAt(target.columnPos)!;
    const at = target.side === 'left' ? target.columnPos : target.columnPos + col.nodeSize;
    tr.insert(at, newCol);
  } else if (target.node.type === columns) {
    const at = target.side === 'left' ? target.pos + 1 : target.pos + target.node.nodeSize - 1;
    tr.insert(at, newCol);
  } else {
    const oldCol = column!.create(null, target.node);
    const group = columns!.create(
      null,
      target.side === 'left' ? [newCol, oldCol] : [oldCol, newCol],
    );
    tr.replaceWith(target.pos, target.pos + target.node.nodeSize, group);
  }
  deleteBlocks(tr, tr.mapping.map(from, 1), tr.mapping.map(to, -1));
  view.dispatch(tr.setMeta('uiEvent', 'columnDrop').scrollIntoView());
}

function columnDropPlugin() {
  let marker: HTMLDivElement | null = null;
  let current: DropTarget | null = null;

  const host = (view: EditorView) =>
    (view.dom.closest('.editor') ?? view.dom.parentElement) as HTMLElement;
  const hide = (view: EditorView) => {
    current = null;
    marker?.remove();
    marker = null;
    host(view)?.classList.remove('col-drop');
  };
  const show = (view: EditorView, t: DropTarget) => {
    current = t;
    const h = host(view);
    if (!marker) {
      marker = document.createElement('div');
      marker.className = 'column-drop-marker';
      h.appendChild(marker);
    }
    h.classList.add('col-drop');
    const base = h.getBoundingClientRect();
    const r = t.dom.getBoundingClientRect();
    const x = t.side === 'left' ? r.left - 8 : r.right + 6;
    Object.assign(marker.style, {
      left: `${x - base.left}px`,
      top: `${r.top - base.top}px`,
      height: `${Math.max(r.height, 24)}px`,
    });
  };

  return new Plugin({
    key: dropKey,
    props: {
      handleDOMEvents: {
        dragover(view, e) {
          const t = findDropTarget(view, e.clientX, e.clientY);
          if (t) show(view, t);
          else if (current) hide(view);
          return false;
        },
        dragleave(view, e) {
          if (!view.dom.parentElement?.contains(e.relatedTarget as globalThis.Node)) hide(view);
          return false;
        },
        dragend(view) {
          hide(view);
          return false;
        },
      },
      handleDrop(view, e) {
        const t = current ?? findDropTarget(view, e.clientX, e.clientY);
        hide(view);
        if (!t || !view.dragging) return false;
        e.preventDefault();
        applyDrop(view, t);
        view.dragging = null;
        return true;
      },
    },
  });
}

/* ------------------------------- Breiten ---------------------------------- */

const GUTTER = 14; // Breite der Greifzone links einer Spalte (px)

function columnResizePlugin() {
  return new Plugin({
    key: new PluginKey('columnResize'),
    props: {
      handleDOMEvents: {
        mousemove(view, e) {
          if (!view.editable) return false;
          const el = (e.target as HTMLElement).closest?.('[data-column]') as HTMLElement | null;
          view.dom
            .querySelectorAll('.column.gutter-hover')
            .forEach((c) => c !== el && c.classList.remove('gutter-hover'));
          if (!el || !el.previousElementSibling) return false;
          const near = e.clientX - el.getBoundingClientRect().left < GUTTER;
          el.classList.toggle('gutter-hover', near);
          return false;
        },
        mouseleave(view) {
          view.dom
            .querySelectorAll('.column.gutter-hover')
            .forEach((c) => c.classList.remove('gutter-hover'));
          return false;
        },
        mousedown(view, e) {
          if (!view.editable || e.button !== 0) return false;
          const el = e.target as HTMLElement;
          if (!el.hasAttribute?.('data-column')) return false;
          const prevEl = el.previousElementSibling as HTMLElement | null;
          const r = el.getBoundingClientRect();
          if (!prevEl || e.clientX - r.left >= GUTTER) return false;
          e.preventDefault();
          startResize(view, prevEl, el, e.clientX);
          return true;
        },
      },
    },
  });
}

function startResize(view: EditorView, prevEl: HTMLElement, el: HTMLElement, startX: number) {
  const posOf = (dom: HTMLElement) => view.posAtDOM(dom, 0) - 1;
  const prevPos = posOf(prevEl);
  const pos = posOf(el);
  const prev = view.state.doc.nodeAt(prevPos);
  const cur = view.state.doc.nodeAt(pos);
  if (prev?.type.name !== 'column' || cur?.type.name !== 'column') return;
  const wSum = (Number(prev.attrs.width) || 1) + (Number(cur.attrs.width) || 1);
  const pxPrev = prevEl.getBoundingClientRect().width;
  const pxSum = pxPrev + el.getBoundingClientRect().width;
  let wp = Number(prev.attrs.width) || 1;
  el.classList.add('resizing');
  document.body.classList.add('col-resizing');

  const move = (e: MouseEvent) => {
    const px = Math.min(Math.max(pxPrev + e.clientX - startX, pxSum * 0.15), pxSum * 0.85);
    wp = Math.round((wSum * px * 100) / pxSum) / 100;
    prevEl.style.flexGrow = String(wp);
    el.style.flexGrow = String(Math.round((wSum - wp) * 100) / 100);
  };
  const up = () => {
    document.removeEventListener('mousemove', move);
    document.removeEventListener('mouseup', up);
    el.classList.remove('resizing');
    document.body.classList.remove('col-resizing');
    const tr = view.state.tr;
    const p = view.state.doc.nodeAt(prevPos);
    const c = view.state.doc.nodeAt(pos);
    if (p?.type.name !== 'column' || c?.type.name !== 'column') return;
    tr.setNodeMarkup(prevPos, undefined, { ...p.attrs, width: wp });
    tr.setNodeMarkup(pos, undefined, { ...c.attrs, width: Math.round((wSum - wp) * 100) / 100 });
    view.dispatch(tr);
  };
  document.addEventListener('mousemove', move);
  document.addEventListener('mouseup', up);
}

/* ----------------------------- Block-Aktionen ----------------------------- */

/** Block an Position `pos` in Spalten setzen bzw. eine Spalte daneben anlegen. */
export function addColumnBeside(state: EditorState, pos: number): Transaction | null {
  const node = state.doc.nodeAt(pos);
  if (!node) return null;
  const { column, columns, paragraph } = state.schema.nodes as Record<string, NodeType>;
  const tr = state.tr;
  const $pos = state.doc.resolve(pos);
  const empty = () => column!.create(null, paragraph!.create());
  if ($pos.parent.type === column) {
    const group = $pos.node($pos.depth - 1);
    if (group.childCount >= MAX_COLUMNS) return null;
    const at = $pos.after($pos.depth);
    tr.insert(at, empty());
    return tr.setSelection(TextSelection.create(tr.doc, at + 2));
  }
  if (node.type === columns) {
    if (node.childCount >= MAX_COLUMNS) return null;
    const at = pos + node.nodeSize - 1;
    tr.insert(at, empty());
    return tr.setSelection(TextSelection.create(tr.doc, at + 2));
  }
  const group = columns!.create(null, [column!.create(null, node), empty()]);
  tr.replaceWith(pos, pos + node.nodeSize, group);
  return tr.setSelection(TextSelection.create(tr.doc, pos + 1 + node.nodeSize + 2 + 2));
}

/** Spaltengruppe, in der `pos` liegt, auflösen: Spalteninhalte untereinander. */
export function unwrapColumnsAt(state: EditorState, pos: number): Transaction | null {
  const $pos = state.doc.resolve(pos);
  for (let d = $pos.depth; d > 0; d--) {
    const node = $pos.node(d);
    if (node.type.name !== 'columns') continue;
    const start = $pos.before(d);
    const blocks: PmNode[] = [];
    node.forEach((col) => col.forEach((b) => blocks.push(b)));
    return state.tr.replaceWith(start, start + node.nodeSize, blocks);
  }
  const node = state.doc.nodeAt(pos);
  if (node?.type.name === 'columns') {
    const blocks: PmNode[] = [];
    node.forEach((col) => col.forEach((b) => blocks.push(b)));
    return state.tr.replaceWith(pos, pos + node.nodeSize, blocks);
  }
  return null;
}

/** Block innerhalb seines Elternknotens um eine Stelle verschieben. */
export function moveBlock(state: EditorState, pos: number, dir: -1 | 1): Transaction | null {
  const node = state.doc.nodeAt(pos);
  if (!node) return null;
  const $pos = state.doc.resolve(pos);
  const index = $pos.index();
  const parent = $pos.parent;
  const tr = state.tr;
  if (dir < 0) {
    if (index === 0) return null;
    const prev = parent.child(index - 1);
    tr.delete(pos, pos + node.nodeSize).insert(pos - prev.nodeSize, node);
    return tr;
  }
  if (index >= parent.childCount - 1) return null;
  const next = parent.child(index + 1);
  tr.insert(pos + node.nodeSize + next.nodeSize, node).delete(pos, pos + node.nodeSize);
  return tr;
}

/** Block löschen; eine dadurch leere Spalte verschwindet mit. */
export function deleteBlock(state: EditorState, pos: number): Transaction | null {
  const node = state.doc.nodeAt(pos);
  if (!node) return null;
  const tr = state.tr;
  const $pos = state.doc.resolve(pos);
  if ($pos.parent.type.name === 'column' && $pos.parent.childCount === 1) {
    const group = $pos.node($pos.depth - 1);
    if (group.childCount > 1) {
      const colPos = $pos.before($pos.depth);
      tr.delete(colPos, colPos + $pos.parent.nodeSize);
      return unwrapSingleColumns(tr);
    }
  }
  if (state.doc.childCount === 1 && $pos.depth === 0) {
    return tr.replaceWith(pos, pos + node.nodeSize, state.schema.nodes.paragraph!.create());
  }
  tr.delete(pos, pos + node.nodeSize);
  return unwrapSingleColumns(tr);
}
