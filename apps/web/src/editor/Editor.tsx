import { HocuspocusProvider } from '@hocuspocus/provider';
import type { Editor as TiptapEditor } from '@tiptap/core';
import Collaboration from '@tiptap/extension-collaboration';
import CollaborationCaret from '@tiptap/extension-collaboration-caret';
import Highlight from '@tiptap/extension-highlight';
import Image from '@tiptap/extension-image';
import { TableKit } from '@tiptap/extension-table';
import { Placeholder } from '@tiptap/extensions';
import { TextSelection } from '@tiptap/pm/state';
import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import { BubbleMenu } from '@tiptap/react/menus';
import StarterKit from '@tiptap/starter-kit';
import {
  Bold,
  Code,
  Highlighter,
  Italic,
  Link as LinkIcon,
  Strikethrough,
  TextQuote,
  Underline as UnderlineIcon,
} from 'lucide-react';
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { TaskStateDto } from '@team-app/shared';
import { api } from '../lib/api';
import { subscribe } from '../lib/live';
import * as Y from 'yjs';
import { t } from '../i18n';
import {
  Callout,
  FileAttachment,
  FileDrop,
  PageLink,
  PageLinkSuggest,
  SlashCommand,
  TableEditing,
  type EditorCtx,
} from './extensions';
import { openSnippetDialog } from '../lib/snippets';
import { docImageHandlers } from '../lib/lightbox';
import { Mention, MentionSuggest } from './mention';
import { SnippetSuggest } from './snippet';
import { BlockHandle } from './BlockMenu';
import { Column, Columns } from './columns';
import { TaskListProgress } from './tasklist';
import { applyTaskStates, LinkedTaskItem, taskIdsIn } from './taskItems';
import { ContactCard, LinkCard, ProjectCard, Video } from './embeds';

export type Peer = { clientId: number; name: string; color: string };
export type CollabStatus = 'connecting' | 'connected' | 'disconnected';
export type EditorHandle = {
  setContent: (json: Record<string, unknown>) => void;
  focus: () => void;
};

type Props = {
  ctx: EditorCtx;
  editable: boolean;
  user: { name: string; color: string };
  onStatus?: (s: CollabStatus, synced: boolean) => void;
  onPeers?: (peers: Peer[]) => void;
};

const wsUrl = () =>
  `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/collab`;

/** Seiteninhalt mit Echtzeit-Bearbeitung. Ein Editor je Seite (key = Seiten-ID). */
export const PageEditor = forwardRef<EditorHandle, Props>(function PageEditor(props, ref) {
  const [collab, setCollab] = useState<{ doc: Y.Doc; provider: HocuspocusProvider } | null>(null);
  const pageId = props.ctx.pageId;

  useEffect(() => {
    const doc = new Y.Doc();
    const provider = new HocuspocusProvider({
      url: wsUrl(),
      name: pageId,
      document: doc,
      token: 'cookie',
    });
    setCollab({ doc, provider });
    return () => {
      provider.destroy();
      doc.destroy();
    };
  }, [pageId]);

  if (!collab) return null;
  return <CollabEditor key={collab.provider.document.guid} {...props} {...collab} ref={ref} />;
});

const CollabEditor = forwardRef<EditorHandle, Props & { doc: Y.Doc; provider: HocuspocusProvider }>(
  function CollabEditor(props, ref) {
    const { ctx, user, doc, provider } = props;
    const ctxRef = useRef(ctx);
    ctxRef.current = ctx;

    useEffect(() => {
      const onStatus = ({ status }: { status: CollabStatus }) =>
        props.onStatus?.(status, provider.isSynced);
      const onSynced = () => props.onStatus?.('connected', true);
      const onAwareness = () => {
        const states = provider.awareness?.getStates() ?? new Map();
        const peers: Peer[] = [];
        states.forEach((s, clientId) => {
          const u = (s as { user?: { name: string; color: string } }).user;
          if (u && clientId !== provider.awareness?.clientID) peers.push({ clientId, ...u });
        });
        props.onPeers?.(peers);
      };
      provider.on('status', onStatus);
      provider.on('synced', onSynced);
      provider.awareness?.on('change', onAwareness);
      return () => {
        provider.off('status', onStatus);
        provider.off('synced', onSynced);
        provider.awareness?.off('change', onAwareness);
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [provider]);

    const extensions = useMemo(
      () => [
        StarterKit.configure({
          undoRedo: false,
          heading: { levels: [1, 2, 3] },
          link: {
            openOnClick: false,
            autolink: true,
            defaultProtocol: 'https',
            HTMLAttributes: { rel: 'noopener noreferrer', target: '_blank' },
          },
          dropcursor: { color: 'var(--accent)', width: 2, class: 'drop-cursor' },
        }),
        Placeholder.configure({
          placeholder: ({ node }) =>
            node.type.name === 'heading' ? t.wiki.placeholderHeading : t.wiki.placeholder,
        }),
        Highlight,
        TaskListProgress,
        LinkedTaskItem.configure({
          nested: true,
          ctx: { source: () => ctxRef.current.taskSource?.() ?? null },
        }),
        TableKit.configure({ table: { resizable: true } }),
        TableEditing,
        Image.configure({
          inline: false,
          allowBase64: false,
          HTMLAttributes: { class: 'doc-image' },
        }),
        Callout,
        Columns,
        Column,
        LinkCard,
        ContactCard.configure({ pageId: ctx.pageId }),
        ProjectCard.configure({ pageId: ctx.pageId }),
        Video.configure({ ctx }),
        PageLink,
        FileAttachment,
        FileDrop.configure({ ctx }),
        SlashCommand.configure({ ctx }),
        PageLinkSuggest,
        Mention,
        MentionSuggest.configure({ pageId: ctx.pageId }),
        SnippetSuggest.configure({ workspaceId: ctx.workspaceId }),
        Collaboration.configure({ document: doc }),
        CollaborationCaret.configure({ provider, user }),
      ],
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [doc, provider],
    );

    const editor = useEditor(
      {
        extensions,
        editable: props.editable,
        editorProps: { attributes: { class: 'prose', spellcheck: 'true', lang: 'de' } },
      },
      [extensions],
    );

    useEffect(() => {
      editor?.setEditable(props.editable);
    }, [editor, props.editable]);

    useTaskItemSync(editor);

    useImperativeHandle(ref, () => ({
      setContent: (json) => editor?.chain().setContent(json).run(),
      focus: () => editor?.commands.focus('start'),
    }));

    if (!editor) return null;
    return (
      <div className="editor" {...docImageHandlers(props.editable)}>
        {props.editable && (
          <>
            <BlockHandle editor={editor} />
            <FormatMenu editor={editor} workspaceId={ctx.workspaceId} />
            <TableMenu editor={editor} />
          </>
        )}
        <EditorContent editor={editor} />
      </div>
    );
  },
);

function FormatMenu({ editor, workspaceId }: { editor: TiptapEditor; workspaceId: string }) {
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      underline: e.isActive('underline'),
      strike: e.isActive('strike'),
      code: e.isActive('code'),
      highlight: e.isActive('highlight'),
      link: e.isActive('link'),
    }),
  });
  const f = t.wiki.format;
  const setLink = () => {
    if (s.link) return editor.chain().focus().unsetLink().run();
    const url = window.prompt(f.linkPrompt, 'https://');
    if (url && url !== 'https://')
      editor.chain().focus().extendMarkRange('link').setLink({ href: url }).run();
  };
  // Markierung als Snippet: Inhalt mit Formatierung übernehmen.
  const saveSnippet = () => {
    const { from, to } = editor.state.selection;
    const content = editor.state.selection.content().content.toJSON() as unknown[];
    openSnippetDialog({
      workspaceId,
      content: { type: 'doc', content },
      text: editor.state.doc.textBetween(from, to, '\n', ' '),
    });
  };
  const btn = (on: boolean, title: string, icon: React.ReactNode, run: () => unknown) => (
    <button
      type="button"
      className={on ? 'on' : undefined}
      title={title}
      aria-pressed={on}
      onClick={() => void run()}
    >
      {icon}
    </button>
  );
  return (
    <BubbleMenu
      editor={editor}
      pluginKey="formatMenu"
      className="bubble"
      shouldShow={({ editor: e, from, to }) =>
        from !== to &&
        e.isEditable &&
        e.state.selection instanceof TextSelection &&
        !e.isActive('image') &&
        !e.isActive('codeBlock') &&
        !e.isActive('pageLink')
      }
    >
      {btn(s.bold, f.bold, <Bold />, () => editor.chain().focus().toggleBold().run())}
      {btn(s.italic, f.italic, <Italic />, () => editor.chain().focus().toggleItalic().run())}
      {btn(s.underline, f.underline, <UnderlineIcon />, () =>
        editor.chain().focus().toggleUnderline().run(),
      )}
      {btn(s.strike, f.strike, <Strikethrough />, () =>
        editor.chain().focus().toggleStrike().run(),
      )}
      {btn(s.code, f.code, <Code />, () => editor.chain().focus().toggleCode().run())}
      {btn(s.highlight, f.highlight, <Highlighter />, () =>
        editor.chain().focus().toggleHighlight().run(),
      )}
      <span className="sep" />
      {btn(s.link, s.link ? f.unlink : f.link, <LinkIcon />, setLink)}
      <span className="sep" />
      {btn(false, f.snippet, <TextQuote />, saveSnippet)}
    </BubbleMenu>
  );
}

/** Leiste an der ganzen Tabelle ausrichten (unter der Tabelle), nicht an der Schreibmarke. */
function tableRect(editor: TiptapEditor) {
  const { node } = editor.view.domAtPos(editor.state.selection.from);
  const el = (node instanceof Element ? node : node.parentElement)?.closest('.tableWrapper');
  return el ? { getBoundingClientRect: () => el.getBoundingClientRect() } : null;
}

function TableMenu({ editor }: { editor: TiptapEditor }) {
  const tb = t.wiki.table;
  const item = (label: string, run: () => unknown) => (
    <button type="button" onClick={() => void run()}>
      {label}
    </button>
  );
  return (
    <BubbleMenu
      editor={editor}
      pluginKey="tableMenu"
      className="bubble text table-menu"
      options={{
        placement: 'bottom-start',
        offset: 10,
        flip: { padding: 12 },
        shift: { padding: 12 },
      }}
      getReferencedVirtualElement={() => tableRect(editor)}
      shouldShow={({ editor: e, from, to }) => e.isEditable && e.isActive('table') && from === to}
    >
      {item(tb.addRowAfter, () => editor.chain().focus().addRowAfter().run())}
      {item(tb.addColAfter, () => editor.chain().focus().addColumnAfter().run())}
      {item(tb.deleteRow, () => editor.chain().focus().deleteRow().run())}
      {item(tb.deleteCol, () => editor.chain().focus().deleteColumn().run())}
      {item(tb.header, () => editor.chain().focus().toggleHeaderRow().run())}
      <span className="sep" />
      {item(tb.deleteTable, () => editor.chain().focus().deleteTable().run())}
    </BubbleMenu>
  );
}

/** Checklistenpunkte, die Aufgaben sind: Stand laden, live nachladen und Haken angleichen. */
function useTaskItemSync(editor: TiptapEditor | null) {
  const [ids, setIds] = useState<string[]>([]);
  const qc = useQueryClient();
  useEffect(() => {
    if (!editor) return;
    const read = () => {
      const next = taskIdsIn(editor.state.doc).sort();
      setIds((prev) => (prev.join() === next.join() ? prev : next));
    };
    read();
    editor.on('update', read);
    return () => void editor.off('update', read);
  }, [editor]);
  const key = ['taskState', ids.join()];
  const { data } = useQuery({
    queryKey: key,
    queryFn: () => api<TaskStateDto[]>('/api/tasks/state', { method: 'POST', body: { ids } }),
    enabled: ids.length > 0,
  });
  useEffect(() => {
    const reload = () => void qc.invalidateQueries({ queryKey: ['taskState'] });
    const offs = ids.map((id) => subscribe(id, reload));
    return () => offs.forEach((off) => off());
  }, [ids, qc]);
  useEffect(() => {
    if (editor && !editor.isDestroyed && data) applyTaskStates(editor.view, data);
  }, [editor, data]);
}
