import { useState, type FormEvent } from 'react';
import type { Editor } from '@tiptap/react';
import {
  Bold,
  CheckSquare,
  Code2,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  Link as LinkIcon,
  List,
  ListOrdered,
  Quote,
  Redo2,
  Strikethrough,
  Underline as UnderlineIcon,
  Undo2,
  Unlink,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { isSafeHttpUrl } from '@/lib/url';
import { cn } from '@/lib/utils';

interface EditorToolbarProps {
  editor: Editor | null;
  readOnly: boolean;
}

export function EditorToolbar({ editor, readOnly }: EditorToolbarProps) {
  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkError, setLinkError] = useState<string | null>(null);

  if (!editor) return null;

  const buttonClass = (active: boolean) =>
    cn(
      'inline-flex h-8 w-8 items-center justify-center rounded border border-transparent text-xs transition-colors',
      active
        ? 'bg-[hsl(var(--muted))] border-[hsl(var(--border))] text-[hsl(var(--foreground))]'
        : 'text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))] hover:text-[hsl(var(--foreground))]',
      readOnly && 'opacity-40 pointer-events-none',
    );

  const openLinkModal = () => {
    const existing = (editor.getAttributes('link').href as string | undefined) ?? '';
    setLinkUrl(existing);
    setLinkError(null);
    setLinkModalOpen(true);
  };

  const applyLink = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = linkUrl.trim();
    if (!trimmed) {
      editor.chain().focus().unsetLink().run();
      setLinkModalOpen(false);
      return;
    }
    if (!isSafeHttpUrl(trimmed)) {
      setLinkError('Only valid http:// or https:// URLs are permitted.');
      return;
    }
    editor.chain().focus().extendMarkRange('link').setLink({ href: trimmed }).run();
    setLinkModalOpen(false);
  };

  return (
    <>
      <div
        role="toolbar"
        aria-label="Document formatting toolbar"
        className="flex flex-wrap items-center gap-1 border-b bg-[hsl(var(--card))] px-3 py-2"
      >
        <button
          type="button"
          aria-label="Heading 1"
          title="Heading 1"
          disabled={readOnly}
          onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}
          className={buttonClass(editor.isActive('heading', { level: 1 }))}
        >
          <Heading1 className="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-label="Heading 2"
          title="Heading 2"
          disabled={readOnly}
          onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
          className={buttonClass(editor.isActive('heading', { level: 2 }))}
        >
          <Heading2 className="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-label="Heading 3"
          title="Heading 3"
          disabled={readOnly}
          onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
          className={buttonClass(editor.isActive('heading', { level: 3 }))}
        >
          <Heading3 className="h-4 w-4" />
        </button>

        <span className="mx-1 h-5 w-px bg-[hsl(var(--border))]" aria-hidden="true" />

        <button
          type="button"
          aria-label="Bold"
          title="Bold"
          disabled={readOnly}
          onClick={() => editor.chain().focus().toggleBold().run()}
          className={buttonClass(editor.isActive('bold'))}
        >
          <Bold className="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-label="Italic"
          title="Italic"
          disabled={readOnly}
          onClick={() => editor.chain().focus().toggleItalic().run()}
          className={buttonClass(editor.isActive('italic'))}
        >
          <Italic className="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-label="Underline"
          title="Underline"
          disabled={readOnly}
          onClick={() => editor.chain().focus().toggleUnderline().run()}
          className={buttonClass(editor.isActive('underline'))}
        >
          <UnderlineIcon className="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-label="Strikethrough"
          title="Strikethrough"
          disabled={readOnly}
          onClick={() => editor.chain().focus().toggleStrike().run()}
          className={buttonClass(editor.isActive('strike'))}
        >
          <Strikethrough className="h-4 w-4" />
        </button>

        <span className="mx-1 h-5 w-px bg-[hsl(var(--border))]" aria-hidden="true" />

        <button
          type="button"
          aria-label="Bullet list"
          title="Bullet list"
          disabled={readOnly}
          onClick={() => editor.chain().focus().toggleBulletList().run()}
          className={buttonClass(editor.isActive('bulletList'))}
        >
          <List className="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-label="Numbered list"
          title="Numbered list"
          disabled={readOnly}
          onClick={() => editor.chain().focus().toggleOrderedList().run()}
          className={buttonClass(editor.isActive('orderedList'))}
        >
          <ListOrdered className="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-label="Task list"
          title="Task list"
          disabled={readOnly}
          onClick={() => editor.chain().focus().toggleTaskList().run()}
          className={buttonClass(editor.isActive('taskList'))}
        >
          <CheckSquare className="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-label="Blockquote"
          title="Blockquote"
          disabled={readOnly}
          onClick={() => editor.chain().focus().toggleBlockquote().run()}
          className={buttonClass(editor.isActive('blockquote'))}
        >
          <Quote className="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-label="Code block"
          title="Code block"
          disabled={readOnly}
          onClick={() => editor.chain().focus().toggleCodeBlock().run()}
          className={buttonClass(editor.isActive('codeBlock'))}
        >
          <Code2 className="h-4 w-4" />
        </button>

        <span className="mx-1 h-5 w-px bg-[hsl(var(--border))]" aria-hidden="true" />

        <button
          type="button"
          aria-label="Insert link"
          title="Insert link"
          disabled={readOnly}
          onClick={openLinkModal}
          className={buttonClass(editor.isActive('link'))}
        >
          <LinkIcon className="h-4 w-4" />
        </button>
        {editor.isActive('link') && (
          <button
            type="button"
            aria-label="Remove link"
            title="Remove link"
            disabled={readOnly}
            onClick={() => editor.chain().focus().unsetLink().run()}
            className={buttonClass(false)}
          >
            <Unlink className="h-4 w-4" />
          </button>
        )}

        <span className="mx-1 h-5 w-px bg-[hsl(var(--border))]" aria-hidden="true" />

        <button
          type="button"
          aria-label="Undo"
          title="Undo"
          disabled={readOnly || !editor.can().undo()}
          onClick={() => editor.chain().focus().undo().run()}
          className={buttonClass(false)}
        >
          <Undo2 className="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-label="Redo"
          title="Redo"
          disabled={readOnly || !editor.can().redo()}
          onClick={() => editor.chain().focus().redo().run()}
          className={buttonClass(false)}
        >
          <Redo2 className="h-4 w-4" />
        </button>
      </div>

      <Modal
        open={linkModalOpen}
        onClose={() => setLinkModalOpen(false)}
        title="Insert link"
        description="Enter an https:// or http:// URL."
      >
        <form onSubmit={applyLink} className="space-y-4">
          <Input
            label="URL"
            value={linkUrl}
            onChange={(e) => setLinkUrl(e.target.value)}
            placeholder="https://example.com"
            error={linkError ?? undefined}
            autoFocus
          />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setLinkModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Apply</Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
