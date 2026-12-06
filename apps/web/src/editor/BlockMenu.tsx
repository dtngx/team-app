import type { Editor } from '@tiptap/core';
import DragHandle from '@tiptap/extension-drag-handle-react';
import type { Node as PmNode } from '@tiptap/pm/model';
import { NodeSelection, TextSelection, type Transaction } from '@tiptap/pm/state';
import {
  ArrowDown,
  ArrowUp,
  CheckSquare,
  Code,
  Columns2,
  Copy,
  GripVertical,
  Heading1,
  Heading2,
  Heading3,
  Info,
  List,
  ListOrdered,
  Pilcrow,
  Plus,
  Quote,
  Rows2,
  Trash2,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../i18n';
import type { ProgressStyle } from './tasklist';
import { addColumnBeside, deleteBlock, MAX_COLUMNS, moveBlock, unwrapColumnsAt } from './columns';

type Target = { node: PmNode; pos: number };

/** Kinder von Hinweis und Zitat werden mit ihrem Block gezogen, Spalten selbst nie einzeln. */
const nestedRules = [
  {
    id: 'columnsAndContainers',
    evaluate: ({ node, parent }: { node: PmNode; parent: PmNode | null }) => {
      if (node.type.name === 'column') return 1000;
      const p = parent?.type.name;
      if (p === 'callout' || p === 'blockquote') return 1000;
      return 0;
    },
  },
];

/** Griff links neben jedem Block: ziehen zum Verschieben (auch in Spalten), klicken für das Block-Menü. */
export function BlockHandle({ editor }: { editor: Editor }) {
  const target = useRef<Target | null>(null);
  const menuOpen = useRef(false);
  const [menu, setMenu] = useState<{ target: Target; rect: DOMRect } | null>(null);

  const close = () => {
    menuOpen.current = false;
    setMenu(null);
    editor.view.dispatch(editor.state.tr.setMeta('lockDragHandle', false));
  };

  const openMenu = (e: React.MouseEvent) => {
    const tg = target.current;
    if (!tg) return;
    menuOpen.current = true;
    // Griff festhalten und Block sichtbar markieren, solange das Menü offen ist.
    const sel = NodeSelection.create(editor.state.doc, tg.pos);
    editor.view.dispatch(editor.state.tr.setSelection(sel).setMeta('lockDragHandle', true));
    setMenu({ target: tg, rect: (e.currentTarget as HTMLElement).getBoundingClientRect() });
  };

  const addBelow = () => {
    const tg = target.current;
    if (!tg) return;
    const { node, pos } = tg;
    const chain = editor.chain().focus();
    if (node.type.name === 'paragraph' && node.content.size === 0) {
      chain
        .setTextSelection(pos + 1)
        .insertContent('/')
        .run();
      return;
    }
    const at = pos + node.nodeSize;
    chain
      .insertContentAt(at, { type: 'paragraph', content: [{ type: 'text', text: '/' }] })
      .setTextSelection(at + 2)
      .run();
  };

  return (
    <>
      <DragHandle
        editor={editor}
        className="drag-handle"
        nested={{ rules: nestedRules, edgeDetection: 'none' }}
        onNodeChange={({ node, pos }) => {
          if (!menuOpen.current) target.current = node ? { node, pos } : null;
        }}
      >
        <button
          type="button"
          className="dh-btn"
          title={t.wiki.block.add}
          aria-label={t.wiki.block.add}
          onClick={addBelow}
          draggable={false}
        >
          <Plus size={16} />
        </button>
        <button
          type="button"
          className="dh-btn grip"
          title={t.wiki.block.handle}
          aria-label={t.wiki.block.handle}
          onClick={openMenu}
        >
          <GripVertical size={16} />
        </button>
      </DragHandle>
      {menu && <BlockMenu editor={editor} {...menu} onClose={close} />}
    </>
  );
}

const TURN_INTO: {
  key: string;
  icon: ReactNode;
  label: keyof typeof t.wiki.slash;
  run: (e: Editor) => unknown;
}[] = [
  { key: 'p', icon: <Pilcrow />, label: 'text', run: (e) => e.commands.setParagraph() },
  { key: 'h1', icon: <Heading1 />, label: 'h1', run: (e) => e.commands.setHeading({ level: 1 }) },
  { key: 'h2', icon: <Heading2 />, label: 'h2', run: (e) => e.commands.setHeading({ level: 2 }) },
  { key: 'h3', icon: <Heading3 />, label: 'h3', run: (e) => e.commands.setHeading({ level: 3 }) },
  { key: 'ul', icon: <List />, label: 'bullet', run: (e) => e.commands.toggleBulletList() },
  {
    key: 'ol',
    icon: <ListOrdered />,
    label: 'ordered',
    run: (e) => e.commands.toggleOrderedList(),
  },
  { key: 'todo', icon: <CheckSquare />, label: 'todo', run: (e) => e.commands.toggleTaskList() },
  { key: 'quote', icon: <Quote />, label: 'quote', run: (e) => e.commands.toggleBlockquote() },
  {
    key: 'callout',
    icon: <Info />,
    label: 'callout',
    run: (e) => e.chain().setParagraph().wrapIn('callout').run(),
  },
  { key: 'code', icon: <Code />, label: 'code', run: (e) => e.commands.toggleCodeBlock() },
];

function activeKey(node: PmNode) {
  switch (node.type.name) {
    case 'paragraph':
      return 'p';
    case 'heading':
      return `h${node.attrs.level as number}`;
    case 'codeBlock':
      return 'code';
    default:
      return '';
  }
}

function BlockMenu(props: { editor: Editor; target: Target; rect: DOMRect; onClose: () => void }) {
  const { editor, target, rect, onClose } = props;
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ top: rect.bottom + 4, left: rect.left });
  const b = t.wiki.block;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const h = el.offsetHeight;
    const w = el.offsetWidth;
    const top =
      rect.bottom + 4 + h > innerHeight - 8 ? Math.max(8, rect.top - h - 4) : rect.bottom + 4;
    const left = Math.min(rect.left, innerWidth - w - 8);
    setPos({ top, left: Math.max(8, left) });
  }, [rect]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as globalThis.Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  // Ziel neu auflösen: das Dokument kann sich durch andere Personen geändert haben.
  const live = () => {
    const node = editor.state.doc.nodeAt(target.pos);
    return node && node.type === target.node.type ? { node, pos: target.pos } : null;
  };
  const apply = (tr: Transaction | null) => {
    if (tr) editor.view.dispatch(tr.scrollIntoView());
    onClose();
    editor.commands.focus();
  };

  const { node } = target;
  const $pos = editor.state.doc.resolve(target.pos);
  const index = $pos.index();
  const inColumn = $pos.parent.type.name === 'column';
  const isColumns = node.type.name === 'columns';
  const group = inColumn ? $pos.node($pos.depth - 1) : isColumns ? node : null;
  const canTurn = node.isTextblock;
  // Checkliste (auch wenn ein einzelner Punkt gegriffen wurde): Fortschrittsanzeige wählen.
  const listPos =
    node.type.name === 'taskList'
      ? target.pos
      : node.type.name === 'taskItem' && $pos.parent.type.name === 'taskList'
        ? $pos.before($pos.depth)
        : null;
  const list = listPos !== null ? editor.state.doc.nodeAt(listPos) : null;
  const progress = (list?.attrs.progress ?? null) as ProgressStyle;
  const setProgress = (p: ProgressStyle) => {
    if (listPos === null || !list) return onClose();
    apply(editor.state.tr.setNodeMarkup(listPos, undefined, { ...list.attrs, progress: p }));
  };
  const active = activeKey(node);

  const turnInto = (run: (e: Editor) => unknown) => {
    const l = live();
    if (!l) return onClose();
    editor.commands.setTextSelection(l.pos + 1);
    run(editor);
    onClose();
    editor.commands.focus();
  };

  const item = (
    icon: ReactNode,
    label: string,
    run: () => void,
    opts?: { danger?: boolean; disabled?: boolean; hint?: string },
  ) => (
    <button
      type="button"
      role="menuitem"
      className={`item${opts?.danger ? ' danger' : ''}`}
      disabled={opts?.disabled}
      onClick={run}
    >
      {icon}
      {label}
      {opts?.hint && <small>{opts.hint}</small>}
    </button>
  );

  return createPortal(
    <div
      ref={ref}
      className="popover block-menu"
      role="menu"
      style={{ position: 'fixed', top: pos.top, left: pos.left }}
    >
      {canTurn && (
        <>
          <div className="bm-label">{b.turnInto}</div>
          <div className="bm-turn">
            {TURN_INTO.map((x) => (
              <button
                key={x.key}
                type="button"
                className={x.key === active ? 'on' : undefined}
                title={t.wiki.slash[x.label]}
                aria-label={t.wiki.slash[x.label]}
                onClick={() => turnInto(x.run)}
              >
                {x.icon}
              </button>
            ))}
          </div>
          <hr />
        </>
      )}
      {list && (
        <>
          <div className="bm-label">{t.wiki.progress.title}</div>
          <div className="bm-seg" role="group">
            {(
              [
                [null, t.wiki.progress.off],
                ['bar', t.wiki.progress.bar],
                ['ring', t.wiki.progress.ring],
              ] as const
            ).map(([v, label]) => (
              <button
                key={label}
                type="button"
                className={progress === v ? 'on' : undefined}
                aria-pressed={progress === v}
                onClick={() => setProgress(v)}
              >
                {label}
              </button>
            ))}
          </div>
          <hr />
        </>
      )}
      {item(<Copy />, b.duplicate, () => {
        const l = live();
        if (!l) return onClose();
        const at = l.pos + l.node.nodeSize;
        const tr = editor.state.tr.insert(at, l.node);
        apply(tr.setSelection(TextSelection.near(tr.doc.resolve(at + 1))));
      })}
      {item(
        <Columns2 />,
        inColumn || isColumns ? b.addColumn : b.columnBeside,
        () => apply(addColumnBeside(editor.state, target.pos)),
        { disabled: !!group && group.childCount >= MAX_COLUMNS },
      )}
      {(inColumn || isColumns) &&
        item(<Rows2 />, b.unwrapColumns, () => apply(unwrapColumnsAt(editor.state, target.pos)))}
      <hr />
      {item(<ArrowUp />, b.moveUp, () => apply(moveBlock(editor.state, target.pos, -1)), {
        disabled: index === 0,
      })}
      {item(<ArrowDown />, b.moveDown, () => apply(moveBlock(editor.state, target.pos, 1)), {
        disabled: index >= $pos.parent.childCount - 1,
      })}
      <hr />
      {item(<Trash2 />, b.remove, () => apply(deleteBlock(editor.state, target.pos)), {
        danger: true,
      })}
    </div>,
    document.body,
  );
}
