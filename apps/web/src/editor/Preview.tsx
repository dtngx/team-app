import Highlight from '@tiptap/extension-highlight';
import Image from '@tiptap/extension-image';
import { TaskItem } from '@tiptap/extension-list';
import { TableKit } from '@tiptap/extension-table';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { Column, Columns } from './columns';
import { TaskListProgress } from './tasklist';
import { ContactCard, LinkCard, ProjectCard, Video } from './embeds';
import { Callout, FileAttachment, PageLink } from './extensions';
import { docImageHandlers } from '../lib/lightbox';

/** Gespeicherten Stand nur anzeigen (Verlauf). */
export function Preview({ content }: { content: Record<string, unknown> }) {
  const editor = useEditor(
    {
      editable: false,
      content,
      extensions: [
        StarterKit.configure({ link: { openOnClick: false } }),
        Highlight,
        TaskListProgress,
        TaskItem.configure({ nested: true }),
        TableKit,
        Image.configure({ HTMLAttributes: { class: 'doc-image' } }),
        Callout,
        Columns,
        Column,
        LinkCard,
        ContactCard,
        ProjectCard,
        Video,
        PageLink,
        FileAttachment,
      ],
      editorProps: { attributes: { class: 'prose' } },
    },
    [content],
  );
  return <EditorContent editor={editor} className="editor preview" {...docImageHandlers(false)} />;
}
