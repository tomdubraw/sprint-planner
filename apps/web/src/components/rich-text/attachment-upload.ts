import { Extension } from "@tiptap/core";
import type { Node as ProseNode } from "@tiptap/pm/model";
import { Plugin, Selection, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import {
  type AttachmentDto,
  type AttachmentSource,
  attachmentUrl,
} from "@/api/queries/attachments";
import { isAttachmentId } from "./markdown";
import { uploadPlaceholdersKey } from "./upload-placeholders";

/** What the editor knows of its surroundings when a file arrives; read at that moment, not at creation. */
export type UploadTarget = {
  upload: (source: AttachmentSource, file: File) => Promise<AttachmentDto>;
  source: AttachmentSource;
  /** The wording of the placeholder shown while a file is on its way. */
  placeholderText: (name: string) => string;
  onError: (error: unknown, file: File) => void;
};

type Options = {
  target: () => UploadTarget | undefined;
  /** Called once a stored file has been inserted into the document. */
  onInserted: () => void;
};

type Meta = { add: { id: number; pos: number; text: string } } | { remove: number };

const key = uploadPlaceholdersKey;

function placeholderWidget(text: string) {
  const span = document.createElement("span");
  span.textContent = text;
  span.setAttribute("role", "status");
  span.contentEditable = "false";
  span.className = "text-muted-foreground italic";
  return span;
}

/**
 * A position of `tr` inside a text block, as close as possible to `pos`. A point between blocks (below the
 * last one, after select-all, beside a picture) is moved into the nearest text block; a document with none
 * there gets an empty paragraph at `pos`. May add that paragraph to `tr`.
 */
function inlineAnchor(tr: Transaction, pos: number): number {
  const at = Math.max(0, Math.min(pos, tr.doc.content.size));
  if (tr.doc.resolve(at).parent.inlineContent) return at;
  const near = Selection.near(tr.doc.resolve(at), -1);
  if (near.$to.parent.inlineContent) return near.to;
  const paragraph = tr.doc.type.schema.nodes.paragraph?.createAndFill();
  if (!paragraph) return at;
  tr.insert(at, paragraph);
  return at + 1;
}

/** Where the placeholder of `id` is now: the decoration follows every edit made around it. */
function positionOf(view: EditorView, id: number): number | null {
  const found = key.getState(view.state)?.find(undefined, undefined, (spec) => spec.id === id);
  return found?.[0]?.from ?? null;
}

function removePlaceholder(view: EditorView, id: number) {
  if (view.isDestroyed) return;
  const meta: Meta = { remove: id };
  view.dispatch(view.state.tr.setMeta(key, meta));
}

/** The node that stands for the stored file: a picture, or a link named after the file. */
function nodeFor(doc: ProseNode, pos: number, file: AttachmentDto): ProseNode | null {
  const { schema } = doc.type;
  if (!isAttachmentId(file.id)) return null;
  const href = attachmentUrl(file.id);
  // Neither a picture nor a link fits in a code block: the Markdown of the link is written as it is.
  const insideCode = doc.resolve(pos).parent.type.spec.code === true;
  if (insideCode) return schema.text(`[${file.filename}](${href})`);
  if (file.kind === "image")
    return schema.nodes.attachmentImage?.create({ id: file.id, alt: file.filename }) ?? null;
  const link = schema.marks.link;
  return schema.text(file.filename, link ? [link.create({ href })] : []);
}

function insertAt(view: EditorView, id: number, file: AttachmentDto, onInserted: () => void) {
  if (view.isDestroyed) return;
  const pos = positionOf(view, id);
  if (pos === null) return;
  const meta: Meta = { remove: id };
  const tr = view.state.tr;
  // Edits made meanwhile may have left the placeholder outside a text block: a stored file is never dropped.
  const at = inlineAnchor(tr, pos);
  const node = nodeFor(tr.doc, at, file);
  if (node) tr.insert(at, node);
  view.dispatch(tr.setMeta(key, meta));
  if (node) onInserted();
}

let nextId = 0;

function start(
  view: EditorView,
  files: File[],
  at: number,
  target: UploadTarget,
  onInserted: () => void,
) {
  // Uploads run side by side, but their results land in the order of the drop.
  let previous: Promise<unknown> = Promise.resolve();
  for (const file of files) {
    const id = nextId++;
    const tr = view.state.tr;
    const anchor = inlineAnchor(tr, at);
    const meta: Meta = { add: { id, pos: anchor, text: target.placeholderText(file.name) } };
    view.dispatch(tr.setMeta(key, meta));
    const sent = target.upload(target.source, file);
    const turn = previous;
    previous = sent
      .then(
        async (stored) => {
          await turn.catch(() => {});
          insertAt(view, id, stored, onInserted);
        },
        // A failure is reported at once: nothing is waiting to be inserted before it.
        (error) => {
          removePlaceholder(view, id);
          target.onError(error, file);
        },
      )
      .catch(() => {});
  }
}

const SINGLE_IMAGE = /^\s*(?:<meta[^>]*>\s*|<!--[^>]*-->\s*)*<img\b[^>]*>\s*(?:<!--[^>]*-->\s*)*$/i;

/**
 * Files that are the point of a paste: a screenshot, a copied web image. A clipboard that also carries
 * text (a spreadsheet or a document adds a picture of the selection) is a text paste.
 */
function pastedFiles(data: DataTransfer | null): File[] {
  const files = filesOf(data?.files);
  if (!data || files.length === 0) return [];
  if (data.getData("text/plain").trim() !== "") return [];
  const html = data.getData("text/html");
  return html.trim() === "" || SINGLE_IMAGE.test(html) ? files : [];
}

function filesOf(list: FileList | File[] | undefined | null): File[] {
  return list ? Array.from(list) : [];
}

/**
 * Pasting or dropping files uploads them, when the surrounding context allows it (otherwise the editor
 * behaves as before). Each file leaves a placeholder at the insertion point, kept apart from the document
 * so it never reaches the Markdown; the stored file replaces it wherever the text has moved to.
 */
export const AttachmentUpload = Extension.create<Options>({
  name: "attachmentUpload",
  addOptions() {
    return { target: () => undefined, onInserted: () => {} };
  },
  addProseMirrorPlugins() {
    const { target, onInserted } = this.options;
    return [
      new Plugin<DecorationSet>({
        key,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, set) {
            const meta = tr.getMeta(key) as Meta | undefined;
            let next = set.map(tr.mapping, tr.doc);
            if (meta && "add" in meta) {
              const { id, pos, text } = meta.add;
              // Same side for all: placeholders at one position keep the order they were added in.
              next = next.add(tr.doc, [
                Decoration.widget(pos, () => placeholderWidget(text), { id, side: 1 }),
              ]);
            } else if (meta && "remove" in meta) {
              const id = meta.remove;
              next = next.remove(next.find(undefined, undefined, (spec) => spec.id === id));
            }
            return next;
          },
        },
        props: {
          decorations: (state) => key.getState(state),
          handleDOMEvents: {
            paste: (view, event) => {
              const files = pastedFiles(event.clipboardData);
              const current = target();
              if (files.length === 0 || !current) return false;
              event.preventDefault();
              start(view, files, view.state.selection.to, current, onInserted);
              return true;
            },
            drop: (view, event) => {
              const files = filesOf(event.dataTransfer?.files);
              const current = target();
              if (files.length === 0 || !current) return false;
              event.preventDefault();
              let at = view.state.selection.to;
              try {
                at = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos ?? at;
              } catch {
                // No layout (a test environment): the caret stands for the drop point.
              }
              start(view, files, at, current, onInserted);
              return true;
            },
          },
        },
      }),
    ];
  },
});
