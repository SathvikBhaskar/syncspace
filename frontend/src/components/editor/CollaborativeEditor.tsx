import { useEffect } from 'react';
import Collaboration from '@tiptap/extension-collaboration';
import CollaborationCaret from '@tiptap/extension-collaboration-caret';
import Link from '@tiptap/extension-link';
import Placeholder from '@tiptap/extension-placeholder';
import TaskItem from '@tiptap/extension-task-item';
import TaskList from '@tiptap/extension-task-list';
import Underline from '@tiptap/extension-underline';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import type { YjsSocketProvider } from '@/lib/yjs-socket-provider';
import { isSafeHttpUrl } from '@/lib/url';
import { EditorToolbar } from './EditorToolbar';

interface CollaborativeEditorProps {
  provider: YjsSocketProvider;
  userName: string;
  userColor: string;
  canEdit: boolean;
}

export function CollaborativeEditor({
  provider,
  userName,
  userColor,
  canEdit,
}: CollaborativeEditorProps) {
  const editor = useEditor(
    {
      extensions: [
        StarterKit.configure({
          undoRedo: false,
          link: false,
          underline: false,
        }),
        Underline,
        Link.configure({
          openOnClick: true,
          autolink: true,
          HTMLAttributes: {
            rel: 'noopener noreferrer nofollow',
            target: '_blank',
          },
          isAllowedUri: (url) => isSafeHttpUrl(url),
        }),
        TaskList,
        TaskItem.configure({
          nested: true,
        }),
        Placeholder.configure({
          placeholder: canEdit
            ? 'Start writing collaboratively...'
            : 'Read-only document view',
        }),
        Collaboration.configure({
          document: provider.doc,
        }),
        CollaborationCaret.configure({
          provider,
          user: {
            name: userName,
            color: userColor,
          },
        }),
      ],
      editable: canEdit,
    },
    [provider],
  );

  useEffect(() => {
    if (!editor) return;
    editor.setEditable(canEdit);
  }, [editor, canEdit]);

  useEffect(() => {
    return () => {
      editor?.destroy();
    };
  }, [editor]);

  return (
    <div className="flex flex-col rounded-lg border bg-[hsl(var(--card))] shadow-sm overflow-hidden">
      <EditorToolbar editor={editor} readOnly={!canEdit} />
      <div className="p-6 sm:p-8" data-testid="collaborative-editor-surface">
        <EditorContent editor={editor} />
      </div>
    </div>
  );
}
