import { EditorContent, useEditor } from "@tiptap/react";
import { useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { richTextExtensions } from "./markdown";

/** Typography for rich text, with theme tokens only so dark mode stays readable. */
export const RICH_TEXT_CLASSES =
  "text-sm leading-relaxed text-foreground [&_.ProseMirror]:outline-none [&_p]:my-1.5 " +
  "[&_h1]:mt-3 [&_h1]:mb-1.5 [&_h1]:text-xl [&_h1]:font-semibold [&_h2]:mt-3 [&_h2]:mb-1.5 [&_h2]:text-lg [&_h2]:font-semibold " +
  "[&_h3]:mt-2 [&_h3]:mb-1 [&_h3]:text-base [&_h3]:font-semibold " +
  "[&_ul]:my-1.5 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-1.5 [&_ol]:list-decimal [&_ol]:pl-5 " +
  "[&_ul[data-type=taskList]]:list-none [&_ul[data-type=taskList]]:pl-1 [&_li[data-type=taskItem]]:flex [&_li[data-type=taskItem]]:items-start [&_li[data-type=taskItem]]:gap-2 " +
  "[&_li[data-type=taskItem]>label]:mt-1 [&_li[data-type=taskItem]>div]:flex-1 [&_li>p]:my-0 " +
  "[&_blockquote]:my-2 [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground " +
  "[&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[0.85em] " +
  "[&_pre]:my-2 [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:bg-muted [&_pre]:p-3 [&_pre_code]:bg-transparent [&_pre_code]:p-0 " +
  "[&_a]:text-primary [&_a]:underline [&_a]:underline-offset-2 [&_hr]:my-3 [&_hr]:border-border " +
  "[&_.is-editor-empty:first-child::before]:pointer-events-none [&_.is-editor-empty:first-child::before]:float-left [&_.is-editor-empty:first-child::before]:h-0 " +
  "[&_.is-editor-empty:first-child::before]:text-muted-foreground [&_.is-editor-empty:first-child::before]:content-[attr(data-placeholder)]";

/** Read-only rendering of a Markdown string. Raw HTML in it is shown as text, never interpreted. */
export function RichText({ markdown }: { markdown: string }) {
  const { t } = useTranslation();
  const extensions = useMemo(
    () => richTextExtensions({ checkboxLabel: (text) => t("richText.checkboxLabel", { text }) }),
    [t],
  );
  const editor = useEditor({
    extensions,
    content: markdown,
    contentType: "markdown",
    editable: false,
    // TipTap adds role="textbox" by default; read-only content is plain content, not a field.
    editorProps: { attributes: { role: "presentation" } },
  });
  // Follow later changes of the prop (a save, a refetch); the first value is already loaded above.
  const loaded = useRef(markdown);
  useEffect(() => {
    if (!editor || loaded.current === markdown) return;
    loaded.current = markdown;
    editor.commands.setContent(markdown, { contentType: "markdown", emitUpdate: false });
  }, [editor, markdown]);
  return <EditorContent editor={editor} className={RICH_TEXT_CLASSES} />;
}
