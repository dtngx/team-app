import type { TaskSource } from '../lib/taskComposer';
import type { FileDto } from '@team-app/shared';
import { Extension, mergeAttributes, Node, type Editor } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type ReactNodeViewProps,
} from '@tiptap/react';
import Suggestion from '@tiptap/suggestion';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import {
  Briefcase,
  CheckSquare,
  Code,
  Columns2,
  Columns3,
  Contact,
  Globe,
  Video as VideoIcon,
  FilePlus,
  Table2,
  FileText,
  Heading1,
  Heading2,
  Heading3,
  Image as ImageIcon,
  Info,
  Link2,
  List,
  ListOrdered,
  Minus,
  Paperclip,
  Pilcrow,
  Quote,
  Table,
} from 'lucide-react';
import { t } from '../i18n';
import { PageIcon } from '../lib/icons';
import { pageTitles, searchPages } from '../lib/pages';
import { toast } from '../lib/toast';
import { renderSuggest, type MenuItem } from './suggest';
import { focusNewEmbed, isVideoFile } from './embeds';

/** Was der Editor von der Seite braucht (Hochladen, Unterseiten anlegen). */
export type EditorCtx = {
  pageId: string;
  workspaceId: string;
  upload: (file: File) => Promise<FileDto>;
  createSubpage: (kind?: 'page' | 'database') => Promise<{ id: string; workspaceId: string }>;
  /** Quelle für Aufgaben aus Checklistenpunkten (aktueller Titel); fehlt bei Snippets. */
  taskSource?: () => { workspaceId: string; source: TaskSource } | null;
};

/* --------------------------- Hinweis-Block --------------------------- */

export const Callout = Node.create({
  name: 'callout',
  group: 'block',
  content: 'paragraph+',
  defining: true,
  parseHTML: () => [{ tag: 'div[data-callout]' }],
  renderHTML: ({ HTMLAttributes }) => [
    'div',
    mergeAttributes(HTMLAttributes, { 'data-callout': '' }),
    0,
  ],
  addNodeView: () => ReactNodeViewRenderer(CalloutView),
});

function CalloutView() {
  return (
    <NodeViewWrapper className="callout-block">
      <span className="callout-icon" contentEditable={false}>
        <Info size={16} />
      </span>
      <NodeViewContent className="callout-body" />
    </NodeViewWrapper>
  );
}

/* --------------------------- Link zu Seite --------------------------- */

/** Titel verlinkter Seiten gesammelt laden (eine Anfrage für viele Links). */
const pending = new Map<
  string,
  ((v: { title: string; icon: string | null; workspaceId: string } | null) => void)[]
>();
let timer: ReturnType<typeof setTimeout> | null = null;
function loadTitle(id: string) {
  return new Promise<{ title: string; icon: string | null; workspaceId: string } | null>(
    (resolve) => {
      pending.set(id, [...(pending.get(id) ?? []), resolve]);
      timer ??= setTimeout(async () => {
        const batch = new Map(pending);
        pending.clear();
        timer = null;
        try {
          const res = await pageTitles([...batch.keys()]);
          for (const [k, cbs] of batch) cbs.forEach((cb) => cb(res[k] ?? null));
        } catch {
          for (const cbs of batch.values()) cbs.forEach((cb) => cb(null));
        }
      }, 30);
    },
  );
}

export const PageLink = Node.create({
  name: 'pageLink',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes: () => ({ id: { default: null }, title: { default: '' } }),
  parseHTML: () => [{ tag: 'a[data-page-link]' }],
  renderHTML: ({ HTMLAttributes }) => [
    'a',
    mergeAttributes({ 'data-page-link': '', href: `#${HTMLAttributes.id}` }),
    HTMLAttributes.title || t.wiki.untitled,
  ],
  renderText: ({ node }) => (node.attrs.title as string) || t.wiki.untitled,
  addNodeView: () => ReactNodeViewRenderer(PageLinkView),
});

function PageLinkView({ node }: ReactNodeViewProps) {
  const id = node.attrs.id as string;
  const { data, isLoading } = useQuery({
    queryKey: ['pageTitle', id],
    queryFn: () => loadTitle(id),
    staleTime: 15_000,
  });
  const title = data?.title || (node.attrs.title as string) || t.wiki.untitled;
  return (
    <NodeViewWrapper as="span" className="page-link-wrap">
      {data ? (
        <Link
          to="/w/$id/seite/$pageId"
          params={{ id: data.workspaceId, pageId: id }}
          className="page-link"
        >
          <PageIcon icon={data.icon} size={14} />
          <span>{title}</span>
        </Link>
      ) : (
        <span className="page-link missing" title={isLoading ? undefined : t.wiki.missingPage}>
          <FileText size={14} />
          <span>{isLoading ? title : t.wiki.missingPage}</span>
        </span>
      )}
    </NodeViewWrapper>
  );
}

/* ------------------------------ Anhang ------------------------------- */

export const FileAttachment = Node.create({
  name: 'fileAttachment',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes: () => ({ src: { default: null }, name: { default: '' }, size: { default: 0 } }),
  parseHTML: () => [{ tag: 'div[data-file]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes({ 'data-file': '' }, HTMLAttributes)],
  addNodeView: () => ReactNodeViewRenderer(FileView),
});

const formatSize = (n: number) =>
  n > 1024 * 1024
    ? `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} MB`
    : `${Math.max(1, Math.round(n / 1024))} KB`;

function FileView({ node }: ReactNodeViewProps) {
  return (
    <NodeViewWrapper className="file-block" data-drag-handle="">
      <Paperclip size={16} />
      <a
        href={node.attrs.src as string}
        download={node.attrs.name as string}
        contentEditable={false}
      >
        {node.attrs.name as string}
      </a>
      <small>{formatSize(Number(node.attrs.size))}</small>
    </NodeViewWrapper>
  );
}

/* ------------------------------ Hochladen ---------------------------- */

export async function insertFiles(editor: Editor, ctx: EditorCtx, files: File[], pos?: number) {
  for (const f of files) {
    toast(`${t.wiki.uploading} ${f.name}`, undefined, 2500);
    try {
      const res = await ctx.upload(f);
      const node = res.mime.startsWith('image/')
        ? { type: 'image', attrs: { src: res.url, alt: res.name } }
        : isVideoFile(f)
          ? { type: 'video', attrs: { src: res.url, name: res.name } }
          : { type: 'fileAttachment', attrs: { src: res.url, name: res.name, size: res.size } };
      const chain = editor.chain().focus();
      if (pos !== undefined) chain.insertContentAt(pos, node);
      else chain.insertContent(node);
      chain.run();
    } catch (e) {
      toast(`${t.wiki.uploadFailed}: ${e instanceof Error ? e.message : f.name}`);
    }
  }
}

function pickFiles(accept: string): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = true;
    input.onchange = () => resolve([...(input.files ?? [])]);
    input.click();
  });
}

/** Dateien per Einfügen oder Ziehen hochladen. */
export const FileDrop = Extension.create<{ ctx: EditorCtx | null }>({
  name: 'fileDrop',
  addOptions: () => ({ ctx: null }),
  addProseMirrorPlugins() {
    const { editor } = this;
    const ctx = this.options.ctx;
    return [
      new Plugin({
        key: new PluginKey('fileDrop'),
        props: {
          handlePaste: (_view, event) => {
            const files = [...(event.clipboardData?.files ?? [])];
            if (!files.length || !ctx || !editor.isEditable) return false;
            void insertFiles(editor, ctx, files);
            return true;
          },
          handleDrop: (view, event, _slice, moved) => {
            const files = [...(event.dataTransfer?.files ?? [])];
            if (moved || !files.length || !ctx || !editor.isEditable) return false;
            const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
            void insertFiles(editor, ctx, files, pos);
            return true;
          },
        },
      }),
    ];
  },
});

/* ------------------------------ Slash-Menü --------------------------- */

function slashItems(ctx: EditorCtx | null): MenuItem[] {
  const s = t.wiki.slash;
  const basic = s.groupBasic;
  const insert = s.groupInsert;
  const items: MenuItem[] = [
    {
      key: 'p',
      label: s.text,
      icon: <Pilcrow />,
      group: basic,
      run: (e, r) => e.chain().focus().deleteRange(r).setParagraph().run(),
    },
    {
      key: 'h1',
      label: s.h1,
      hint: '#',
      icon: <Heading1 />,
      group: basic,
      run: (e, r) => e.chain().focus().deleteRange(r).setHeading({ level: 1 }).run(),
    },
    {
      key: 'h2',
      label: s.h2,
      hint: '##',
      icon: <Heading2 />,
      group: basic,
      run: (e, r) => e.chain().focus().deleteRange(r).setHeading({ level: 2 }).run(),
    },
    {
      key: 'h3',
      label: s.h3,
      hint: '###',
      icon: <Heading3 />,
      group: basic,
      run: (e, r) => e.chain().focus().deleteRange(r).setHeading({ level: 3 }).run(),
    },
    {
      key: 'ul',
      label: s.bullet,
      hint: '-',
      icon: <List />,
      group: basic,
      run: (e, r) => e.chain().focus().deleteRange(r).toggleBulletList().run(),
    },
    {
      key: 'ol',
      label: s.ordered,
      hint: '1.',
      icon: <ListOrdered />,
      group: basic,
      run: (e, r) => e.chain().focus().deleteRange(r).toggleOrderedList().run(),
    },
    {
      key: 'todo',
      label: s.todo,
      hint: '[]',
      icon: <CheckSquare />,
      group: basic,
      run: (e, r) => e.chain().focus().deleteRange(r).toggleTaskList().run(),
    },
    {
      key: 'quote',
      label: s.quote,
      hint: '>',
      icon: <Quote />,
      group: basic,
      run: (e, r) => e.chain().focus().deleteRange(r).toggleBlockquote().run(),
    },
    {
      key: 'callout',
      label: s.callout,
      icon: <Info />,
      group: basic,
      run: (e, r) =>
        e
          .chain()
          .focus()
          .deleteRange(r)
          .insertContent({ type: 'callout', content: [{ type: 'paragraph' }] })
          .run(),
    },
    {
      key: 'code',
      label: s.code,
      hint: '```',
      icon: <Code />,
      group: basic,
      run: (e, r) => e.chain().focus().deleteRange(r).toggleCodeBlock().run(),
    },
    {
      key: 'hr',
      label: s.divider,
      hint: '---',
      icon: <Minus />,
      group: basic,
      run: (e, r) => e.chain().focus().deleteRange(r).setHorizontalRule().run(),
    },
    {
      key: 'spalten2',
      label: s.columns2,
      icon: <Columns2 />,
      group: insert,
      run: (e, r) => e.chain().focus().deleteRange(r).insertColumns(2).run(),
    },
    {
      key: 'spalten3',
      label: s.columns3,
      icon: <Columns3 />,
      group: insert,
      run: (e, r) => e.chain().focus().deleteRange(r).insertColumns(3).run(),
    },
    {
      key: 'table',
      label: s.table,
      icon: <Table />,
      group: insert,
      run: (e, r) =>
        e
          .chain()
          .focus()
          .deleteRange(r)
          .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
          .run(),
    },
    {
      key: 'weblink',
      label: s.webLink,
      hint: 'URL',
      icon: <Globe />,
      group: insert,
      run: (e, r) => {
        focusNewEmbed();
        e.chain().focus().deleteRange(r).insertContent({ type: 'linkCard' }).run();
      },
    },
    {
      key: 'kontakt',
      label: s.contact,
      icon: <Contact />,
      group: insert,
      run: (e, r) => {
        focusNewEmbed();
        e.chain().focus().deleteRange(r).insertContent({ type: 'contactCard' }).run();
      },
    },
    {
      key: 'projekt',
      label: s.project,
      icon: <Briefcase />,
      group: insert,
      run: (e, r) => {
        focusNewEmbed();
        e.chain().focus().deleteRange(r).insertContent({ type: 'projectCard' }).run();
      },
    },
    {
      key: 'video youtube vimeo',
      label: s.video,
      icon: <VideoIcon />,
      group: insert,
      run: (e, r) => {
        focusNewEmbed();
        e.chain().focus().deleteRange(r).insertContent({ type: 'video' }).run();
      },
    },
    {
      key: 'link',
      label: s.pageLink,
      hint: '[[',
      icon: <Link2 />,
      group: insert,
      run: (e, r) => e.chain().focus().deleteRange(r).insertContent('[[').run(),
    },
  ];
  if (ctx) {
    items.push(
      {
        key: 'sub',
        label: s.subpage,
        icon: <FilePlus />,
        group: insert,
        run: (e, r) => {
          e.chain().focus().deleteRange(r).run();
          void ctx.createSubpage().then((p) =>
            e
              .chain()
              .focus()
              .insertContent([
                { type: 'pageLink', attrs: { id: p.id, title: '' } },
                { type: 'text', text: ' ' },
              ])
              .run(),
          );
        },
      },
      {
        key: 'database',
        label: s.database,
        icon: <Table2 />,
        group: insert,
        run: (e, r) => {
          e.chain().focus().deleteRange(r).run();
          void ctx.createSubpage('database').then((p) =>
            e
              .chain()
              .focus()
              .insertContent([
                { type: 'pageLink', attrs: { id: p.id, title: '' } },
                { type: 'text', text: ' ' },
              ])
              .run(),
          );
        },
      },
    );
    // Bild und Datei direkt nach der Tabelle, damit sie ohne Scrollen sichtbar sind.
    const at = items.findIndex((i) => i.key === 'table') + 1;
    items.splice(
      at,
      0,
      {
        key: 'img',
        label: s.image,
        icon: <ImageIcon />,
        group: insert,
        run: (e, r) => {
          e.chain().focus().deleteRange(r).run();
          void pickFiles('image/*').then((files) => insertFiles(e, ctx, files));
        },
      },
      {
        key: 'file',
        label: s.file,
        icon: <Paperclip />,
        group: insert,
        run: (e, r) => {
          e.chain().focus().deleteRange(r).run();
          void pickFiles('*/*').then((files) => insertFiles(e, ctx, files));
        },
      },
    );
  }
  return items;
}

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

export const SlashCommand = Extension.create<{ ctx: EditorCtx | null }>({
  name: 'slashCommand',
  addOptions: () => ({ ctx: null }),
  addProseMirrorPlugins() {
    const all = slashItems(this.options.ctx);
    return [
      Suggestion<MenuItem, MenuItem>({
        editor: this.editor,
        pluginKey: new PluginKey('slash'),
        char: '/',
        allowedPrefixes: null,
        placement: 'bottom-start',
        allow: ({ state, range }) => {
          const $from = state.doc.resolve(range.from);
          return !$from.parent.type.spec.code;
        },
        items: ({ query }) => all.filter((i) => norm(`${i.label} ${i.key}`).includes(norm(query))),
        command: ({ editor, range, props }) => props.run(editor, range),
        render: renderSuggest(t.wiki.slash.empty),
      }),
    ];
  },
});

/* ------------------------- Seitensuche mit [[ ------------------------- */

export const PageLinkSuggest = Extension.create({
  name: 'pageLinkSuggest',
  addProseMirrorPlugins() {
    return [
      Suggestion<MenuItem, MenuItem>({
        editor: this.editor,
        pluginKey: new PluginKey('pageLinkSuggest'),
        char: '[[',
        allowSpaces: true,
        allowedPrefixes: null,
        placement: 'bottom-start',
        debounce: 150,
        items: async ({ query }) => {
          if (!query.trim()) return [];
          const hits = await searchPages(query).catch(() => []);
          return hits.slice(0, 8).map((h) => ({
            key: h.id,
            label: h.title || t.wiki.untitled,
            hint: h.workspaceName,
            icon: <PageIcon icon={h.icon} />,
            run: (e, r) =>
              e
                .chain()
                .focus()
                .deleteRange(r)
                .insertContent([
                  { type: 'pageLink', attrs: { id: h.id, title: h.title } },
                  { type: 'text', text: ' ' },
                ])
                .run(),
          }));
        },
        command: ({ editor, range, props }) => props.run(editor, range),
        render: renderSuggest(t.wiki.linkNone),
      }),
    ];
  },
});

/* ---------------------- Tabelle in Bearbeitung ---------------------- */

/**
 * Markiert die Tabelle mit der Schreibmarke. Darunter wird Platz für die Tabellenleiste
 * frei gehalten, damit sie nichts verdeckt.
 */
export const TableEditing = Extension.create({
  name: 'tableEditing',
  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin({
        key: new PluginKey('tableEditing'),
        props: {
          decorations: (state) => {
            if (!editor.isEditable) return null;
            const { $from, empty } = state.selection;
            if (!empty) return null;
            for (let d = $from.depth; d > 0; d--) {
              const node = $from.node(d);
              if (node.type.name === 'table') {
                const pos = $from.before(d);
                return DecorationSet.create(state.doc, [
                  Decoration.node(pos, pos + node.nodeSize, { class: 'is-editing' }),
                ]);
              }
            }
            return null;
          },
        },
      }),
    ];
  },
});
