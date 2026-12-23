import { BoldIcon } from "@animateicons/react/lucide/bold-icon";
import { CodeIcon } from "@animateicons/react/lucide/code-icon";
import { HeadingIcon } from "@animateicons/react/lucide/heading-icon";
import { ItalicIcon } from "@animateicons/react/lucide/italic-icon";
import { LinkIcon } from "@animateicons/react/lucide/link-icon";
import { ListChecksIcon } from "@animateicons/react/lucide/list-checks-icon";
import { ListIcon } from "@animateicons/react/lucide/list-icon";
import { ListOrderedIcon } from "@animateicons/react/lucide/list-ordered-icon";
import { QuoteIcon } from "@animateicons/react/lucide/quote-icon";
import { SquareCodeIcon } from "@animateicons/react/lucide/square-code-icon";
import { StrikethroughIcon } from "@animateicons/react/lucide/strikethrough-icon";
import type { Editor } from "@tiptap/react";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import type { ReactNode } from "react";
import { useCallback, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAttachments } from "@/features/attachments/attachments-context";
import { uploadErrorMessage } from "@/features/attachments/upload-error-message";
import { cn } from "@/lib/utils";
import { AttachmentUpload, type UploadTarget } from "./attachment-upload";
import { richTextExtensions, safeHref } from "./markdown";
import { RICH_TEXT_CLASSES } from "./rich-text";
import { uploadsPending } from "./upload-placeholders";

export type RichTextEditorProps = {
  /** Initial Markdown. The editor is uncontrolled: remount it (`key`) to load another value. */
  value: string;
  onChange?: (md: string) => void;
  onSubmit?: (md: string) => void;
  onCancel?: () => void;
  /** A pasted or dropped file has just been inserted; `md` is the Markdown of the editor at that moment. */
  onAttachmentInserted?: (md: string) => void;
  /** Whether a pasted or dropped file is still on its way. While it is, Ctrl+Enter does not submit. */
  onUploadingChange?: (uploading: boolean) => void;
  placeholder: string;
  autoFocus?: boolean;
  ariaLabel: string;
};

type Action = {
  key: string;
  icon: ReactNode;
  active: (e: Editor) => boolean;
  run: (e: Editor, promptLink: () => string | null) => void;
};

const ICON = 14;
const ACTIONS: Action[] = [
  {
    key: "bold",
    icon: <BoldIcon size={ICON} />,
    active: (e) => e.isActive("bold"),
    run: (e) => e.chain().focus().toggleBold().run(),
  },
  {
    key: "italic",
    icon: <ItalicIcon size={ICON} />,
    active: (e) => e.isActive("italic"),
    run: (e) => e.chain().focus().toggleItalic().run(),
  },
  {
    key: "strike",
    icon: <StrikethroughIcon size={ICON} />,
    active: (e) => e.isActive("strike"),
    run: (e) => e.chain().focus().toggleStrike().run(),
  },
  {
    key: "code",
    icon: <CodeIcon size={ICON} />,
    active: (e) => e.isActive("code"),
    run: (e) => e.chain().focus().toggleCode().run(),
  },
  {
    key: "heading",
    icon: <HeadingIcon size={ICON} />,
    active: (e) => e.isActive("heading"),
    run: (e) => e.chain().focus().toggleHeading({ level: 2 }).run(),
  },
  {
    key: "bulletList",
    icon: <ListIcon size={ICON} />,
    active: (e) => e.isActive("bulletList"),
    run: (e) => e.chain().focus().toggleBulletList().run(),
  },
  {
    key: "orderedList",
    icon: <ListOrderedIcon size={ICON} />,
    active: (e) => e.isActive("orderedList"),
    run: (e) => e.chain().focus().toggleOrderedList().run(),
  },
  {
    key: "taskList",
    icon: <ListChecksIcon size={ICON} />,
    active: (e) => e.isActive("taskList"),
    run: (e) => e.chain().focus().toggleTaskList().run(),
  },
  {
    key: "quote",
    icon: <QuoteIcon size={ICON} />,
    active: (e) => e.isActive("blockquote"),
    run: (e) => e.chain().focus().toggleBlockquote().run(),
  },
  {
    key: "codeBlock",
    icon: <SquareCodeIcon size={ICON} />,
    active: (e) => e.isActive("codeBlock"),
    run: (e) => e.chain().focus().toggleCodeBlock().run(),
  },
  {
    key: "link",
    icon: <LinkIcon size={ICON} />,
    active: (e) => e.isActive("link"),
    run: (e, promptLink) => {
      if (e.isActive("link")) {
        e.chain().focus().unsetLink().run();
        return;
      }
      const href = promptLink();
      if (href !== null && safeHref(href) !== null) e.chain().focus().setLink({ href }).run();
    },
  },
];

function Toolbar({ editor }: { editor: Editor }) {
  const { t } = useTranslation();
  // Re-render on every selection / mark change so `aria-pressed` follows the caret.
  const pressed = useEditorState({
    editor,
    selector: ({ editor: e }) => ACTIONS.map((a) => a.active(e)),
    equalityFn: (a, b) => a !== null && b !== null && a.every((v, i) => v === b[i]),
  });
  return (
    <div
      role="toolbar"
      aria-label={t("richText.toolbar")}
      className="flex flex-wrap gap-0.5 border-b p-1"
    >
      {ACTIONS.map((a, i) => (
        <Button
          key={a.key}
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={t(`richText.${a.key}`)}
          title={t(`richText.${a.key}`)}
          aria-pressed={pressed?.[i] ?? false}
          className={cn(pressed?.[i] && "bg-accent text-accent-foreground")}
          // Keep the caret in the editor when a toolbar button is pressed.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => a.run(editor, () => window.prompt(t("richText.linkPrompt"), "https://"))}
        >
          {a.icon}
        </Button>
      ))}
    </div>
  );
}

/** Markdown editor (TipTap). Raw HTML is never interpreted, links are limited to http, https and mailto. */
export function RichTextEditor({
  value,
  onChange,
  onSubmit,
  onCancel,
  onAttachmentInserted,
  onUploadingChange,
  placeholder,
  autoFocus,
  ariaLabel,
}: RichTextEditorProps) {
  const { t } = useTranslation();
  const { upload, uploadSource } = useAttachments();
  // Read when a file arrives: the editor is created once, the context may change after.
  const uploadTarget = useRef<UploadTarget | undefined>(undefined);
  uploadTarget.current =
    upload && uploadSource
      ? {
          upload,
          source: uploadSource,
          placeholderText: (name) => t("attachments.uploading", { name }),
          onError: (error, file) =>
            toast.error(uploadErrorMessage(error, t), { description: file.name }),
        }
      : undefined;
  const callbacks = useRef({
    onChange,
    onSubmit,
    onCancel,
    onAttachmentInserted,
    onUploadingChange,
  });
  callbacks.current = { onChange, onSubmit, onCancel, onAttachmentInserted, onUploadingChange };
  const editorRef = useRef<Editor | null>(null);
  const uploading = useRef(false);
  const initial = useRef(value);
  // Markdown as the editor first normalises it: an edit that comes back to it is reported as the original value.
  const normalised = useRef<string | null>(null);
  const report = useCallback((e: Editor) => {
    const md = e.getMarkdown();
    return md === normalised.current ? initial.current : md;
  }, []);
  const extensions = useMemo(
    () => [
      ...richTextExtensions({
        placeholder,
        checkboxLabel: (text) => t("richText.checkboxLabel", { text }),
      }),
      AttachmentUpload.configure({
        target: () => uploadTarget.current,
        onInserted: () => {
          const e = editorRef.current;
          if (e) callbacks.current.onAttachmentInserted?.(report(e));
        },
      }),
    ],
    [placeholder, t, report],
  );
  const editor = useEditor({
    extensions,
    content: value,
    contentType: "markdown",
    autofocus: autoFocus ? "end" : false,
    editorProps: {
      attributes: {
        "aria-label": ariaLabel,
        "aria-multiline": "true",
        class: "min-h-24 px-3 py-2",
      },
      // Runs before the editor's own bindings: Mod-Enter would otherwise insert a hard break.
      // (Escape is handled on the wrapper below: a dialog that already consumed it makes ProseMirror ignore the event.)
      // Ctrl/Cmd+click follows a link (a plain click edits it); only safe hrefs are ever rendered as links.
      handleDOMEvents: {
        click: (_view, event) => {
          if (!(event.metaKey || event.ctrlKey) || !(event.target instanceof Element)) return false;
          const href = event.target.closest("a[href]")?.getAttribute("href");
          if (!href) return false;
          window.open(href, "_blank", "noopener,noreferrer");
          return true;
        },
      },
      handleKeyDown: (_view, event) => {
        const current = editorRef.current;
        if (!current) return false;
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
          event.preventDefault();
          // A file still on its way would be left out of what is submitted.
          if (!uploadsPending(current.state)) callbacks.current.onSubmit?.(report(current));
          return true;
        }
        return false;
      },
    },
    onCreate: ({ editor: e }) => {
      editorRef.current = e;
      normalised.current = e.getMarkdown();
    },
    onUpdate: ({ editor: e }) => callbacks.current.onChange?.(report(e)),
    onTransaction: ({ editor: e }) => {
      const pending = uploadsPending(e.state);
      if (pending === uploading.current) return;
      uploading.current = pending;
      callbacks.current.onUploadingChange?.(pending);
    },
  });

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: catches Escape bubbling up from the editor
    <div
      className="rounded-md border bg-transparent focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50"
      onKeyDown={(e) => {
        if (e.key === "Escape") onCancel?.();
      }}
    >
      {editor && <Toolbar editor={editor} />}
      <EditorContent editor={editor} className={RICH_TEXT_CLASSES} />
    </div>
  );
}
