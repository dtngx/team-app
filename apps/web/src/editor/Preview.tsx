import Highlight from '@tiptap/extension-highlight';
import Image from '@tiptap/extension-image';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { TableKit } from '@tiptap/extension-table';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { Column, Columns } from './columns';
import { Callout, FileAttachment, PageLink } from './extensions';

/** Gespeicherten Stand nur anzeigen (Verlauf). */
export function Preview({ content }: { content: Record<string, unknown> }) {
  const editor = useEditor(
    {
      editable: false,
      content,
      extensions: [
        StarterKit.configure({ link: { openOnClick: false } }),
        Highlight,
        TaskList,
        TaskItem.configure({ nested: true }),
        TableKit,
        Image,
        Callout,
        Columns,
        Column,
        PageLink,
        FileAttachment,
      ],
      editorProps: { attributes: { class: 'prose' } },
    },
    [content],
  );
  return <EditorContent editor={editor} className="editor preview" />;
}
