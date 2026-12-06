import { getSchema } from '@tiptap/core';
import { TaskItem } from '@tiptap/extension-list';
import { EditorState } from '@tiptap/pm/state';
import StarterKit from '@tiptap/starter-kit';
import { describe, expect, it } from 'vitest';
import { joinAdjacentLists, TaskListProgress, taskCounts } from './tasklist';

const schema = getSchema([StarterKit, TaskListProgress, TaskItem.configure({ nested: true })]);
const item = (text: string, checked = false) => ({
  type: 'taskItem',
  attrs: { checked },
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});
const doc = (content: unknown[]) => schema.nodeFromJSON({ type: 'doc', content });

describe('joinAdjacentLists', () => {
  it('führt getrennte Checklisten zusammen, Fortschritt zählt alle Punkte', () => {
    const d = doc([
      { type: 'taskList', attrs: { progress: 'ring' }, content: [item('Punkt 1', true)] },
      { type: 'taskList', content: [item('Punkt 2', true)] },
      { type: 'taskList', content: [item('Punkt 3')] },
    ]);
    const state = EditorState.create({ doc: d });
    const tr = state.tr;
    expect(joinAdjacentLists(tr.doc, tr)).toBe(true);
    expect(tr.doc.childCount).toBe(1);
    const list = tr.doc.firstChild!;
    expect(list.attrs.progress).toBe('ring');
    expect(taskCounts(list)).toEqual({ done: 2, total: 3 });
  });

  it('lässt Listen verschiedener Art und getrennte Listen stehen', () => {
    const d = doc([
      { type: 'taskList', content: [item('A')] },
      { type: 'paragraph', content: [{ type: 'text', text: 'Trenner' }] },
      { type: 'taskList', content: [item('B')] },
      {
        type: 'bulletList',
        content: [{ type: 'listItem', content: [{ type: 'paragraph' }] }],
      },
    ]);
    const tr = EditorState.create({ doc: d }).tr;
    expect(joinAdjacentLists(tr.doc, tr)).toBe(false);
    expect(tr.doc.childCount).toBe(4);
  });
});
