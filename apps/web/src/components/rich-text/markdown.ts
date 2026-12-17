import { Extension } from "@tiptap/core";
import Link from "@tiptap/extension-link";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import Placeholder from "@tiptap/extension-placeholder";
import { Markdown } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import { Marked, type marked } from "marked";

const ALLOWED_PROTOCOLS = ["http:", "https:", "mailto:"];

/** The href when it is an absolute http, https or mailto URL, otherwise null. */
export function safeHref(href: string): string | null {
  // Reject leading whitespace / embedded control characters before the URL parser can "repair" them.
  if (!/^[a-z]+:/i.test(href) || [...href].some((c) => c.charCodeAt(0) <= 0x20 || c === "\u007f"))
    return null;
  try {
    return ALLOWED_PROTOCOLS.includes(new URL(href).protocol) ? href : null;
  } catch {
    return null;
  }
}

/**
 * `@tiptap/markdown` has no `html: false` switch: it hands raw HTML to the schema's DOM parser, which interprets the
 * tags it knows (`<b>`, `<a href>`) and drops the rest silently. A private marked instance without the HTML
 * tokenizers makes `<img onerror=…>` ordinary text, shown exactly as the author typed it, and never an element.
 * The schema has no image node either, so `![alt](url)` is not tokenized as an image: the `!` stays text and
 * `[alt](url)` becomes a regular (safe) link, which is saved as `\![alt](url)` (same rendering, escaped bang).
 * An image with an empty alt would lose its URL that way, so the URL becomes the link text.
 * Links never nest (the schema forbids two link marks on one text): inside a link, `[..](..)` stays plain text.
 * (Returning `undefined`, not `false`, from an overridden tokenizer means "no match" instead of "use the default".)
 * One instance per editor: `use` accumulates state on the instance.
 */
function markedWithoutHtml() {
  const EMPTY_ALT_IMAGE = /^!\[\]\(\s*<?([^\s)>]+)>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/;
  return new Marked({
    tokenizer: {
      html: () => undefined,
      tag: () => undefined,
      link(this: { lexer: { state: { inLink: boolean } } }, src: string) {
        if (this.lexer.state.inLink) return undefined;
        if (!src.startsWith("!")) return false;
        const empty = EMPTY_ALT_IMAGE.exec(src);
        if (!empty) return undefined;
        const href = empty[1] ?? "";
        return {
          type: "link",
          raw: empty[0],
          href,
          title: null,
          text: href,
          tokens: [{ type: "text", raw: href, text: href }],
        };
      },
      reflink(this: { lexer: { state: { inLink: boolean } } }, src: string) {
        return src.startsWith("!") || this.lexer.state.inLink ? undefined : false;
      },
    },
  }) as unknown as typeof marked; // the extension types its option as the `marked` singleton, a Marked instance is what it uses
}

/**
 * Markdown that parses to no block (only link reference definitions, say) is left as a raw string by
 * `@tiptap/markdown`, and TipTap would then parse that string as HTML. Replace it with an empty document.
 */
const NeverParseStringAsHtml = Extension.create({
  name: "neverParseStringAsHtml",
  onBeforeCreate() {
    if (typeof this.editor.options.content === "string")
      this.editor.options.content = { type: "doc", content: [{ type: "paragraph" }] };
  },
});

/** Links open in a new tab; one whose address is not http, https or mailto keeps its text but loses its `href`. */
const SafeLink = Link.extend({
  // Only what Markdown can express: a pasted or parsed target / rel / class is never kept.
  addAttributes() {
    return { href: { default: null }, title: { default: null } };
  },
  renderHTML({ HTMLAttributes }) {
    const { href, title } = HTMLAttributes;
    const safe = typeof href === "string" ? safeHref(href) : null;
    if (safe === null) return ["span", 0];
    return [
      "a",
      { href: safe, ...(title ? { title } : {}), target: "_blank", rel: "noopener noreferrer" },
      0,
    ];
  },
}).configure({
  openOnClick: false,
  autolink: false,
  linkOnPaste: false,
  isAllowedUri: (url) => safeHref(url) !== null,
});

export type RichTextLabels = { placeholder?: string; checkboxLabel: (text: string) => string };

/** Extensions shared by the editor and the read-only renderer. Markdown in, Markdown out. */
export function richTextExtensions({ placeholder, checkboxLabel }: RichTextLabels) {
  return [
    // No trailing node: it appends an empty paragraph after e.g. a final rule, a silent edit the user never made.
    StarterKit.configure({ link: false, underline: false, trailingNode: false }),
    SafeLink,
    TaskList,
    TaskItem.configure({
      nested: true,
      // The node view only sets data-checked; RICH_TEXT_CLASSES lays the item out through data-type.
      HTMLAttributes: { "data-type": "taskItem" },
      a11y: { checkboxLabel: (node) => checkboxLabel(node.textContent) },
    }),
    Markdown.configure({ marked: markedWithoutHtml() }),
    NeverParseStringAsHtml,
    ...(placeholder ? [Placeholder.configure({ placeholder })] : []),
  ];
}
