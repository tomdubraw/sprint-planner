import { Extension, mergeAttributes, Node } from "@tiptap/core";
import Link from "@tiptap/extension-link";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import Paragraph from "@tiptap/extension-paragraph";
import Placeholder from "@tiptap/extension-placeholder";
import { Markdown } from "@tiptap/markdown";
import { ReactMarkViewRenderer, ReactNodeViewRenderer } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Marked, type marked } from "marked";
import { attachmentUrl } from "@/api/queries/attachments";
import { AttachmentImageView, AttachmentLinkView } from "./attachment-image";
import { uploadsPending } from "./upload-placeholders";

const ALLOWED_PROTOCOLS = ["http:", "https:", "mailto:"];

const ATTACHMENT_ID = /^[a-z0-9]+$/;
const ATTACHMENT_HREF = /^\/api\/attachments\/([a-z0-9]+)$/;

/** The id when `href` is exactly `/api/attachments/<id>`, otherwise null. */
export function attachmentIdFromHref(href: string): string | null {
  return ATTACHMENT_HREF.exec(href)?.[1] ?? null;
}

/** Whether `id` can be the id of an attachment (the only thing a reference to one may hold). */
export function isAttachmentId(id: unknown): id is string {
  return typeof id === "string" && ATTACHMENT_ID.test(id);
}

/** The href when it is an absolute http, https or mailto URL or an attachment path, otherwise null. */
export function safeHref(href: string): string | null {
  if (attachmentIdFromHref(href) !== null) return href;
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
 * The only image node is the attachment one, so `![alt](url)` is tokenized as an image only when `url` is exactly an
 * attachment path; any other image is not tokenized: the `!` stays text and
 * `[alt](url)` becomes a regular (safe) link, which is saved as `\![alt](url)` (same rendering, escaped bang).
 * An image with an empty alt would lose its URL that way, so the URL becomes the link text.
 * Links never nest (the schema forbids two link marks on one text): inside a link, `[..](..)` stays plain text.
 * (Returning `undefined`, not `false`, from an overridden tokenizer means "no match" instead of "use the default".)
 * One instance per editor: `use` accumulates state on the instance.
 */
function markedWithoutHtml() {
  const EMPTY_ALT_IMAGE = /^!\[\]\(\s*<?([^\s)>]+)>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/;
  const ATTACHMENT_IMAGE =
    /^!\[((?:[^\]\\\n]|\\.)*)\]\(\/api\/attachments\/([a-z0-9]+)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/;
  return new Marked({
    tokenizer: {
      html: () => undefined,
      tag: () => undefined,
      link(this: { lexer: { state: { inLink: boolean } } }, src: string) {
        if (this.lexer.state.inLink) return undefined;
        if (!src.startsWith("!")) return false;
        const attachment = ATTACHMENT_IMAGE.exec(src);
        if (attachment) {
          const alt = (attachment[1] ?? "").replace(/\\(.)/g, "$1");
          return {
            type: "image",
            raw: attachment[0],
            href: `/api/attachments/${attachment[2]}`,
            title: null,
            text: alt,
            tokens: [],
          };
        }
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

/**
 * The stock paragraph unwraps a paragraph that holds only an image, leaving the inline picture directly in the
 * document (invalid content: editing around it throws). The picture stays inside its paragraph.
 */
const ParagraphKeepingImages = Paragraph.extend({
  parseMarkdown(token, helpers) {
    const tokens = token.tokens ?? [];
    if (tokens.length === 1 && tokens[0]?.type === "image")
      return { type: "paragraph", content: helpers.parseInline(tokens) };
    return this.parent?.(token, helpers) ?? { type: "paragraph" };
  },
});

/** A picture attached to the task: `![alt](/api/attachments/{id})`, and nothing else is an image. */
const AttachmentImage = Node.create({
  name: "attachmentImage",
  group: "inline",
  inline: true,
  atom: true,
  addAttributes() {
    return { id: { default: "" }, alt: { default: "" } };
  },
  parseHTML() {
    return [
      {
        tag: "img[src]",
        getAttrs: (el) => {
          const id = attachmentIdFromHref(el.getAttribute("src") ?? "");
          return id === null ? false : { id, alt: el.getAttribute("alt") ?? "" };
        },
      },
    ];
  },
  renderHTML({ node, HTMLAttributes }) {
    // An id that is not an attachment id (inserted by a command, say) never becomes a picture.
    const id = node.attrs.id;
    if (!isAttachmentId(id)) return ["span", { "data-invalid-attachment": "" }];
    return [
      "img",
      mergeAttributes(HTMLAttributes, { src: attachmentUrl(id), alt: node.attrs.alt, id: null }),
    ];
  },
  addNodeView() {
    return ReactNodeViewRenderer(AttachmentImageView, { as: "span" });
  },
  markdownTokenName: "image",
  parseMarkdown(token) {
    const id = attachmentIdFromHref(String(token.href ?? ""));
    if (id === null) return [];
    return { type: "attachmentImage", attrs: { id, alt: String(token.text ?? "") } };
  },
  renderMarkdown(node) {
    const id = node.attrs?.id;
    if (!isAttachmentId(id)) return "";
    // Only newlines cannot live in a one-line alt; everything else is kept as written.
    const alt = String(node.attrs?.alt ?? "")
      .replace(/[\\[\]]/g, "\\$&")
      .replace(/[\r\n]+/g, " ");
    return `![${alt}](${attachmentUrl(id)})`;
  },
});

/** Links open in a new tab; one whose address is not http, https or mailto keeps its text but loses its `href`. */
const SafeLink = Link.extend({
  addMarkView() {
    const attachmentLink = ReactMarkViewRenderer(AttachmentLinkView, { as: "span" });
    // ProseMirror falls back to `renderHTML` when a mark view has no `dom`: only attachment links get one.
    return (props) =>
      attachmentIdFromHref(String(props.mark.attrs.href ?? "")) === null
        ? (null as never)
        : attachmentLink(props);
  },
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

/**
 * The empty-state placeholder, hidden while an upload's own placeholder sits in the empty paragraph:
 * both texts would be drawn at the same spot.
 */
const PlaceholderUnlessUploading = Placeholder.extend({
  addProseMirrorPlugins() {
    return (this.parent?.() ?? []).map((plugin) => {
      const decorations = plugin.props.decorations;
      plugin.props.decorations = function (state) {
        return uploadsPending(state) ? null : decorations?.call(this, state);
      };
      return plugin;
    });
  },
});

export type RichTextLabels = { placeholder?: string; checkboxLabel: (text: string) => string };

/** Extensions shared by the editor and the read-only renderer. Markdown in, Markdown out. */
export function richTextExtensions({ placeholder, checkboxLabel }: RichTextLabels) {
  return [
    // No trailing node: it appends an empty paragraph after e.g. a final rule, a silent edit the user never made.
    StarterKit.configure({ link: false, underline: false, trailingNode: false, paragraph: false }),
    ParagraphKeepingImages,
    SafeLink,
    AttachmentImage,
    TaskList,
    TaskItem.configure({
      nested: true,
      // The node view only sets data-checked; RICH_TEXT_CLASSES lays the item out through data-type.
      HTMLAttributes: { "data-type": "taskItem" },
      a11y: { checkboxLabel: (node) => checkboxLabel(node.textContent) },
    }),
    Markdown.configure({ marked: markedWithoutHtml() }),
    NeverParseStringAsHtml,
    ...(placeholder ? [PlaceholderUnlessUploading.configure({ placeholder })] : []),
  ];
}
