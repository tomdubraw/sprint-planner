import { useQuery } from "@tanstack/react-query";
import { createEvent, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { HttpResponse, http } from "msw";
import type { ComponentProps } from "react";
import { I18nextProvider } from "react-i18next";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/api/client";
import type { AttachmentDto } from "@/api/queries/attachments";
import {
  AttachmentsContext,
  AttachmentsProvider,
  AttachmentsSource,
  type AttachmentsValue,
} from "@/features/attachments/attachments-context";
import { capabilitiesQuery } from "../../api/queries/capabilities";
import i18n from "../../i18n";
import en from "../../i18n/en-US.json";
import { grantHandlers } from "../../test/fixtures";
import { multipartParts } from "../../test/multipart";
import { renderWithProviders } from "../../test/render-with-providers";
import { server } from "../../test/setup";
import { ThemeProvider } from "../../theme/theme-provider";
import { Toaster } from "../ui/sonner";
import { AttachmentUpload } from "./attachment-upload";
import { RichTextEditor } from "./rich-text-editor";

const dto = (over: Partial<AttachmentDto>): AttachmentDto => ({
  id: "abc123",
  taskId: "t1",
  source: "description",
  uploaderId: "u1",
  uploaderIsSuperAdmin: false,
  filename: "capture.png",
  kind: "image",
  mimeType: "image/png",
  size: 2048,
  createdAt: "2026-12-20T10:00:00.000Z",
  canDelete: true,
  ...over,
});

/** An upload the test settles by hand. */
function pendingUpload() {
  const calls: { source: string; file: File; settle: (r: AttachmentDto | Error) => void }[] = [];
  const upload = vi.fn(
    (source: "description" | "comment", file: File) =>
      new Promise<AttachmentDto>((resolve, reject) => {
        calls.push({ source, file, settle: (r) => (r instanceof Error ? reject(r) : resolve(r)) });
      }),
  );
  return { upload, calls };
}

// ProseMirror adds an empty `img.ProseMirror-separator` after a trailing inline atom: not a picture.
const PICTURE = "img:not(.ProseMirror-separator)";

function renderEditor(
  value: Partial<AttachmentsValue>,
  markdown = "",
  props: Partial<ComponentProps<typeof RichTextEditor>> = {},
) {
  const ids = new Map([
    ["abc123", dto({})],
    ["abc124", dto({ id: "abc124", filename: "devis.pdf", kind: "pdf" })],
    ["abc125", dto({ id: "abc125", filename: "notes.txt", kind: "file" })],
  ]);
  return render(
    <I18nextProvider i18n={i18n}>
      <ThemeProvider>
        <Toaster />
        <AttachmentsContext.Provider value={{ byId: ids, openImage: () => {}, ...value }}>
          <RichTextEditor value={markdown} placeholder="Write…" ariaLabel="Body" {...props} />
        </AttachmentsContext.Provider>
      </ThemeProvider>
    </I18nextProvider>,
  );
}

async function editorOf() {
  const box = await screen.findByRole("textbox", { name: "Body" });
  const editor = (box as HTMLElement & { editor?: Editor }).editor as Editor;
  return { box, editor };
}

const png = () => new File(["x"], "capture.png", { type: "image/png" });
const pdf = () => new File(["x"], "devis.pdf", { type: "application/pdf" });
const paste = (box: HTMLElement, files: File[], data: Record<string, string> = {}) =>
  fireEvent.paste(box, {
    clipboardData: {
      files,
      types: ["Files", ...Object.keys(data)],
      getData: (type: string) => data[type] ?? "",
    },
  });
const drop = (box: HTMLElement, files: File[], at?: { clientX: number; clientY: number }) => {
  const event = createEvent.drop(box, {
    dataTransfer: { files, types: ["Files"], getData: () => "" },
  });
  // jsdom has no DragEvent: the pointer coordinates are not taken from the init.
  if (at)
    Object.defineProperties(event, {
      clientX: { value: at.clientX },
      clientY: { value: at.clientY },
    });
  return fireEvent(box, event);
};
/** jsdom has no layout: the point under the pointer is whatever the test says. */
const pointerAt = (editor: Editor, pos: number) => {
  editor.view.posAtCoords = () => ({ pos, inside: -1, affinity: 1 });
};
const storedPdf = () => dto({ id: "abc124", filename: "devis.pdf", kind: "pdf" });
const storedShot = () => dto({ id: "abc126", filename: "shot.png" });

describe("pasting or dropping files into the editor", () => {
  it("shows a placeholder while a pasted image is sent, never in the Markdown, then the picture", async () => {
    const { upload, calls } = pendingUpload();
    renderEditor({ upload, uploadSource: "description" });
    const { box, editor } = await editorOf();
    paste(box, [png()]);
    expect(await screen.findByText("Uploading capture.png…")).toBeInTheDocument();
    expect(upload).toHaveBeenCalledWith("description", expect.any(File));
    expect(editor.getMarkdown()).toBe("");
    calls[0]?.settle(dto({}));
    await waitFor(() => expect(box.querySelector(PICTURE)).not.toBeNull());
    expect(screen.queryByText("Uploading capture.png…")).toBeNull();
    expect(editor.getMarkdown()).toBe("![capture.png](/api/attachments/abc123)");
  });

  it("inserts a link for a file that is not an image", async () => {
    const { upload, calls } = pendingUpload();
    renderEditor({ upload, uploadSource: "comment" });
    const { box, editor } = await editorOf();
    drop(box, [pdf()]);
    await waitFor(() => expect(upload).toHaveBeenCalledWith("comment", expect.any(File)));
    calls[0]?.settle(dto({ id: "abc124", filename: "devis.pdf", kind: "pdf" }));
    await waitFor(() => expect(editor.getMarkdown()).toBe("[devis.pdf](/api/attachments/abc124)"));
  });

  it("inserts several dropped files in the order of the drop, whichever ends first", async () => {
    const { upload, calls } = pendingUpload();
    renderEditor({ upload, uploadSource: "description" });
    const { box, editor } = await editorOf();
    drop(box, [png(), pdf()]);
    expect(await screen.findByText("Uploading capture.png…")).toBeInTheDocument();
    expect(screen.getByText("Uploading devis.pdf…")).toBeInTheDocument();
    expect(editor.getMarkdown()).toBe("");
    // The second file ends first: it waits for the first one, and lands after it.
    calls[1]?.settle(dto({ id: "abc124", filename: "devis.pdf", kind: "pdf" }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(editor.getMarkdown()).toBe("");
    calls[0]?.settle(dto({}));
    await waitFor(() =>
      expect(editor.getMarkdown()).toBe(
        "![capture.png](/api/attachments/abc123)[devis.pdf](/api/attachments/abc124)",
      ),
    );
  });

  it("puts the file where the placeholder is now, not where it was when it was pasted", async () => {
    const { upload, calls } = pendingUpload();
    renderEditor({ upload, uploadSource: "description" });
    const { box, editor } = await editorOf();
    editor.commands.setContent("after", { contentType: "markdown" });
    editor.commands.focus("start");
    paste(box, [png()]);
    await screen.findByText("Uploading capture.png…");
    // Text typed before the placeholder while the file is on its way.
    editor.chain().focus("start").insertContent("typed ").run();
    calls[0]?.settle(dto({}));
    await waitFor(() => expect(box.querySelector(PICTURE)).not.toBeNull());
    expect(editor.getMarkdown()).toBe("typed ![capture.png](/api/attachments/abc123)after");
  });

  it.each([
    [413, en.attachments.tooLarge],
    [400, en.attachments.typeRefused],
    [500, en.attachments.uploadError],
  ])("on a %i, removes the placeholder, keeps the text and says why", async (status, message) => {
    const { upload, calls } = pendingUpload();
    renderEditor({ upload, uploadSource: "description" });
    const { box, editor } = await editorOf();
    editor.commands.setContent("around", { contentType: "markdown" });
    paste(box, [png()]);
    await screen.findByText("Uploading capture.png…");
    calls[0]?.settle(new ApiError(status));
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.queryByText("Uploading capture.png…")).toBeNull();
    expect(editor.getMarkdown()).toBe("around");
  });

  it("sends nothing when the user may not attach: no upload in the context", async () => {
    renderEditor({ upload: undefined });
    const { box, editor } = await editorOf();
    paste(box, [png()]);
    drop(box, [pdf()]);
    expect(screen.queryByText(/^Uploading/)).toBeNull();
    expect(editor.getMarkdown()).toBe("");
  });
});

describe("what a paste carries", () => {
  it("keeps the text of a mixed clipboard (a spreadsheet puts a picture next to its cells)", async () => {
    const { upload } = pendingUpload();
    renderEditor({ upload, uploadSource: "description" });
    const { box } = await editorOf();
    paste(box, [png()], {
      "text/plain": "a\tb",
      "text/html": "<table><tr><td>a</td><td>b</td></tr></table>",
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(upload).not.toHaveBeenCalled();
    expect(screen.queryByText(/^Uploading/)).toBeNull();
  });

  it("uploads a copied web image: the HTML is that one image", async () => {
    const { upload } = pendingUpload();
    renderEditor({ upload, uploadSource: "description" });
    const { box } = await editorOf();
    paste(box, [png()], { "text/html": '<meta charset="utf-8"><img src="https://ex.fr/p.png">' });
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
  });

  it("uploads a file alone (a screenshot)", async () => {
    const { upload } = pendingUpload();
    renderEditor({ upload, uploadSource: "description" });
    const { box } = await editorOf();
    paste(box, [png()]);
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
  });
});

describe("while an upload is on its way", () => {
  it("does nothing to an editor that was replaced in the meantime", async () => {
    const { upload, calls } = pendingUpload();
    const ids = new Map([["abc123", dto({})]]);
    const tree = (key: string) => (
      <I18nextProvider i18n={i18n}>
        <AttachmentsContext.Provider
          value={{ byId: ids, openImage: () => {}, upload, uploadSource: "description" }}
        >
          <RichTextEditor key={key} value="" placeholder="Write…" ariaLabel="Body" />
        </AttachmentsContext.Provider>
      </I18nextProvider>
    );
    const view = render(tree("one"));
    const { box } = await editorOf();
    paste(box, [png()]);
    await screen.findByText("Uploading capture.png…");
    view.rerender(tree("two"));
    const { editor } = await editorOf();
    calls[0]?.settle(dto({}));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(editor.getMarkdown()).toBe("");
    view.unmount();
  });

  it("reports a failure at once, without waiting for the files before it", async () => {
    const { upload, calls } = pendingUpload();
    renderEditor({ upload, uploadSource: "description" });
    const { box, editor } = await editorOf();
    drop(box, [png(), pdf()]);
    await screen.findByText("Uploading devis.pdf…");
    calls[1]?.settle(new ApiError(413));
    expect(await screen.findByText(en.attachments.tooLarge)).toBeInTheDocument();
    expect(screen.queryByText("Uploading devis.pdf…")).toBeNull();
    expect(screen.getByText("Uploading capture.png…")).toBeInTheDocument();
    calls[0]?.settle(dto({}));
    await waitFor(() =>
      expect(editor.getMarkdown()).toBe("![capture.png](/api/attachments/abc123)"),
    );
  });

  it("does not extend the inserted link with the text typed right after it", async () => {
    const { upload, calls } = pendingUpload();
    renderEditor({ upload, uploadSource: "description" });
    const { box, editor } = await editorOf();
    drop(box, [pdf()]);
    await screen.findByText("Uploading devis.pdf…");
    calls[0]?.settle(dto({ id: "abc124", filename: "devis.pdf", kind: "pdf" }));
    await waitFor(() => expect(editor.getMarkdown()).toContain("devis.pdf"));
    editor.chain().focus("end").insertContent(" typed").run();
    expect(editor.getMarkdown()).toBe("[devis.pdf](/api/attachments/abc124) typed");
  });
});

describe("the editor's own placeholder", () => {
  const EMPTY_STATE = "[data-placeholder], .is-editor-empty";

  it("steps aside while a file is on its way and comes back if it fails", async () => {
    const { upload, calls } = pendingUpload();
    renderEditor({ upload, uploadSource: "description" });
    const { box } = await editorOf();
    expect(box.querySelector(EMPTY_STATE)).not.toBeNull();
    paste(box, [png()]);
    await screen.findByText("Uploading capture.png…");
    // Both texts at once would be drawn on top of each other.
    expect(box.querySelector(EMPTY_STATE)).toBeNull();
    calls[0]?.settle(new ApiError(500));
    await waitFor(() => expect(screen.queryByText("Uploading capture.png…")).toBeNull());
    expect(box.querySelector(EMPTY_STATE)).not.toBeNull();
  });
});

describe("where a file lands when the point is not inside a text block", () => {
  const IMAGE_DOC = "![capture.png](/api/attachments/abc123)";
  const target = { uploadSource: "description" as const };

  it("keeps an existing picture and adds the link after a select-all paste", async () => {
    const { upload, calls } = pendingUpload();
    renderEditor({ upload, ...target }, IMAGE_DOC);
    const { box, editor } = await editorOf();
    editor.commands.selectAll();
    paste(box, [pdf()]);
    await screen.findByText("Uploading devis.pdf…");
    calls[0]?.settle(storedPdf());
    await waitFor(() =>
      expect(editor.getMarkdown()).toContain("[devis.pdf](/api/attachments/abc124)"),
    );
    expect(editor.getMarkdown()).toContain("![capture.png](/api/attachments/abc123)");
  });

  it("inserts a picture after a select-all paste", async () => {
    const { upload, calls } = pendingUpload();
    renderEditor({ upload, ...target }, IMAGE_DOC);
    const { box, editor } = await editorOf();
    editor.commands.selectAll();
    paste(box, [png()]);
    await screen.findByText("Uploading capture.png…");
    calls[0]?.settle(storedShot());
    await waitFor(() =>
      expect(editor.getMarkdown()).toContain("![shot.png](/api/attachments/abc126)"),
    );
    expect(editor.getMarkdown()).toContain("![capture.png](/api/attachments/abc123)");
  });

  it.each([
    ["a link", pdf, storedPdf, "[devis.pdf](/api/attachments/abc124)"],
    ["a picture", png, storedShot, "![shot.png](/api/attachments/abc126)"],
  ])("inserts %s dropped between blocks", async (_name, make, stored, expected) => {
    const { upload, calls } = pendingUpload();
    renderEditor({ upload, ...target }, IMAGE_DOC);
    const { box, editor } = await editorOf();
    pointerAt(editor, 0);
    drop(box, [make()]);
    await waitFor(() => expect(upload).toHaveBeenCalled());
    calls[0]?.settle(stored());
    await waitFor(() => expect(editor.getMarkdown()).toContain(expected));
    expect(editor.getMarkdown()).toContain("![capture.png](/api/attachments/abc123)");
  });
});

describe("the placeholder", () => {
  it("is a status the user cannot edit", async () => {
    const { upload } = pendingUpload();
    renderEditor({ upload, uploadSource: "description" });
    const { box } = await editorOf();
    paste(box, [png()]);
    const placeholder = await screen.findByText("Uploading capture.png…");
    expect(placeholder).toHaveAttribute("role", "status");
    // jsdom keeps `contentEditable` as a plain property.
    expect((placeholder as HTMLElement).contentEditable).toBe("false");
  });
});

describe("which pastes are taken for files", () => {
  it.each([
    ["an image alone", '<img src="https://ex.fr/p.png">'],
    [
      "an image wrapped in clipboard comments and spacing",
      '\n<!--StartFragment-->  <img src="https://ex.fr/p.png">  <!--EndFragment-->  \n',
    ],
    [
      "an image after a charset meta and a line break",
      '<meta charset="utf-8">\n<img src="https://ex.fr/p.png">',
    ],
    ["blank HTML", "  \n"],
  ])("uploads when the HTML is %s", async (_name, html) => {
    const { upload } = pendingUpload();
    renderEditor({ upload, uploadSource: "description" });
    const { box } = await editorOf();
    const notPrevented = paste(box, [png()], { "text/html": html });
    expect(upload).toHaveBeenCalledTimes(1);
    expect(notPrevented).toBe(false);
  });

  it("uploads when the text of the clipboard is blank", async () => {
    const { upload } = pendingUpload();
    renderEditor({ upload, uploadSource: "description" });
    const { box } = await editorOf();
    paste(box, [png()], { "text/plain": "  \n" });
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["text before the image", '<p>hi</p><img src="https://ex.fr/p.png">', {}],
    ["text after the image", '<img src="https://ex.fr/p.png"><p>hi</p>', {}],
    ["two images", '<img src="https://ex.fr/a.png"><img src="https://ex.fr/b.png">', {}],
    ["a table", "<table><tr><td>a</td></tr></table>", {}],
    ["text next to a lone image", '<img src="https://ex.fr/p.png">', { "text/plain": "hello" }],
    ["text alone", "", { "text/plain": "hello" }],
  ])("keeps the paste as it is with %s", async (_name, html, text) => {
    const { upload } = pendingUpload();
    renderEditor({ upload, uploadSource: "description" });
    const { box } = await editorOf();
    paste(box, [png()], { ...text, ...(html ? { "text/html": html } : {}) });
    expect(upload).not.toHaveBeenCalled();
    expect(screen.queryByText(/^Uploading/)).toBeNull();
  });

  it("keeps the editor's own paste away from what it takes for files", async () => {
    const { upload } = pendingUpload();
    renderEditor({ upload, uploadSource: "description" });
    const { box, editor } = await editorOf();
    // Left to the editor, this HTML would put the picture in the document before the upload ends.
    paste(box, [png()], { "text/html": '<img src="/api/attachments/abc123" alt="capture.png">' });
    await screen.findByText("Uploading capture.png…");
    expect(editor.getMarkdown()).toBe("");
  });

  it("leaves a paste without files to the editor", async () => {
    const { upload } = pendingUpload();
    renderEditor({ upload, uploadSource: "description" });
    const { box, editor } = await editorOf();
    paste(box, [], { "text/plain": "hello" });
    expect(upload).not.toHaveBeenCalled();
    expect(editor.getMarkdown()).toBe("hello");
  });

  it("leaves a paste without clipboard to the editor", async () => {
    const { upload } = pendingUpload();
    renderEditor({ upload, uploadSource: "description" });
    const { box } = await editorOf();
    fireEvent.paste(box);
    expect(upload).not.toHaveBeenCalled();
  });

  it("leaves a drop without files to the editor", async () => {
    const { upload } = pendingUpload();
    renderEditor({ upload, uploadSource: "description" });
    const { box, editor } = await editorOf();
    pointerAt(editor, 1);
    fireEvent.drop(box, {
      dataTransfer: { files: [], types: ["text/plain"], getData: () => "hello" },
    });
    expect(upload).not.toHaveBeenCalled();
    expect(editor.getMarkdown()).toBe("hello");
  });

  it("leaves a drop without data to the editor", async () => {
    const { upload } = pendingUpload();
    renderEditor({ upload, uploadSource: "description" });
    const { box } = await editorOf();
    fireEvent.drop(box);
    expect(upload).not.toHaveBeenCalled();
  });

  it("keeps the editor's own drop away from files", async () => {
    const { upload } = pendingUpload();
    renderEditor({ upload, uploadSource: "description" });
    const { box, editor } = await editorOf();
    pointerAt(editor, 1);
    fireEvent.drop(box, {
      dataTransfer: {
        files: [png()],
        types: ["Files", "text/html"],
        getData: (type: string) =>
          type === "text/html" ? '<img src="/api/attachments/abc123" alt="capture.png">' : "",
      },
    });
    await screen.findByText("Uploading capture.png…");
    expect(editor.getMarkdown()).toBe("");
  });

  it("takes over a drop of files so the browser does not open them", async () => {
    const { upload } = pendingUpload();
    renderEditor({ upload, uploadSource: "description" });
    const { box } = await editorOf();
    expect(drop(box, [pdf()])).toBe(false);
    expect(upload).toHaveBeenCalledTimes(1);
  });
});

describe("where a drop lands", () => {
  it("at the point under the pointer, not at the caret", async () => {
    const { upload, calls } = pendingUpload();
    renderEditor({ upload, uploadSource: "description" });
    const { box, editor } = await editorOf();
    editor.commands.setContent("ab", { contentType: "markdown" });
    editor.commands.focus("end");
    const pointer = vi.fn((_coords: { left: number; top: number }) => ({
      pos: 2,
      inside: -1,
      affinity: 1 as const,
    }));
    editor.view.posAtCoords = pointer;
    drop(box, [pdf()], { clientX: 12, clientY: 34 });
    expect(pointer).toHaveBeenCalledTimes(1);
    expect(pointer).toHaveBeenCalledWith({ left: 12, top: 34 });
    calls[0]?.settle(storedPdf());
    await waitFor(() =>
      expect(editor.getMarkdown()).toBe("a[devis.pdf](/api/attachments/abc124)b"),
    );
  });

  it("at the caret when no point is under the pointer", async () => {
    const { upload, calls } = pendingUpload();
    renderEditor({ upload, uploadSource: "description" });
    const { box, editor } = await editorOf();
    editor.commands.setContent("ab", { contentType: "markdown" });
    editor.commands.focus("end");
    editor.view.posAtCoords = () => null;
    drop(box, [pdf()]);
    calls[0]?.settle(storedPdf());
    await waitFor(() =>
      expect(editor.getMarkdown()).toBe("ab[devis.pdf](/api/attachments/abc124)"),
    );
  });

  it("at the caret when the position of the pointer cannot be computed", async () => {
    const { upload, calls } = pendingUpload();
    renderEditor({ upload, uploadSource: "description" });
    const { box, editor } = await editorOf();
    editor.commands.setContent("ab", { contentType: "markdown" });
    editor.commands.focus("end");
    editor.view.posAtCoords = () => {
      throw new Error("no layout");
    };
    drop(box, [pdf()]);
    calls[0]?.settle(storedPdf());
    await waitFor(() =>
      expect(editor.getMarkdown()).toBe("ab[devis.pdf](/api/attachments/abc124)"),
    );
  });

  it("where each placeholder is, whatever the order the files come back in", async () => {
    const { upload, calls } = pendingUpload();
    renderEditor({ upload, uploadSource: "description" });
    const { box, editor } = await editorOf();
    editor.commands.setContent("one two", { contentType: "markdown" });
    editor.commands.focus("end");
    paste(box, [pdf()]);
    await screen.findByText("Uploading devis.pdf…");
    editor.commands.focus("start");
    paste(box, [png()]);
    await screen.findByText("Uploading capture.png…");
    calls[0]?.settle(storedPdf());
    await waitFor(() => expect(screen.queryByText("Uploading devis.pdf…")).toBeNull());
    expect(screen.getByText("Uploading capture.png…")).toBeInTheDocument();
    expect(editor.getMarkdown()).toBe("one two[devis.pdf](/api/attachments/abc124)");
    calls[1]?.settle(dto({}));
    await waitFor(() =>
      expect(editor.getMarkdown()).toBe(
        "![capture.png](/api/attachments/abc123)one two[devis.pdf](/api/attachments/abc124)",
      ),
    );
  });

  it("nowhere when the placeholder is gone with the text around it", async () => {
    const { upload, calls } = pendingUpload();
    const inserted = vi.fn();
    renderEditor({ upload, uploadSource: "description" }, "", { onAttachmentInserted: inserted });
    const { box, editor } = await editorOf();
    editor.commands.setContent("around", { contentType: "markdown" });
    editor.commands.focus("end");
    paste(box, [pdf()]);
    await screen.findByText("Uploading devis.pdf…");
    editor.commands.setContent("other", { contentType: "markdown" });
    expect(screen.queryByText("Uploading devis.pdf…")).toBeNull();
    calls[0]?.settle(storedPdf());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(editor.getMarkdown()).toBe("other");
    expect(inserted).not.toHaveBeenCalled();
  });
});

describe("what is inserted", () => {
  it("is told once the file is in the document, with the Markdown it now has", async () => {
    const { upload, calls } = pendingUpload();
    const inserted = vi.fn();
    renderEditor({ upload, uploadSource: "description" }, "", { onAttachmentInserted: inserted });
    const { box } = await editorOf();
    paste(box, [pdf()]);
    await screen.findByText("Uploading devis.pdf…");
    expect(inserted).not.toHaveBeenCalled();
    calls[0]?.settle(storedPdf());
    await waitFor(() => expect(inserted).toHaveBeenCalledTimes(1));
    expect(inserted).toHaveBeenCalledWith("[devis.pdf](/api/attachments/abc124)");
  });

  it("is a bare text when the point is inside a code block, whatever the kind", async () => {
    const { upload, calls } = pendingUpload();
    renderEditor({ upload, uploadSource: "description" }, "```\ncode\n```");
    const { box, editor } = await editorOf();
    editor.commands.focus("end");
    paste(box, [pdf(), png()]);
    await screen.findByText("Uploading capture.png…");
    calls[0]?.settle(storedPdf());
    calls[1]?.settle(dto({}));
    await waitFor(() =>
      expect(editor.getMarkdown()).toBe(
        "```\ncode[devis.pdf](/api/attachments/abc124)[capture.png](/api/attachments/abc123)\n```",
      ),
    );
    expect(box.querySelector(PICTURE)).toBeNull();
    expect(box.querySelector("a")).toBeNull();
  });

  it("is nothing when the stored file has an id that is not an attachment id", async () => {
    const { upload, calls } = pendingUpload();
    const inserted = vi.fn();
    renderEditor({ upload, uploadSource: "description" }, "", { onAttachmentInserted: inserted });
    const { box, editor } = await editorOf();
    editor.commands.setContent("text", { contentType: "markdown" });
    editor.commands.focus("end");
    paste(box, [pdf()]);
    await screen.findByText("Uploading devis.pdf…");
    calls[0]?.settle(dto({ id: "../Evil", filename: "devis.pdf", kind: "pdf" }));
    await waitFor(() => expect(screen.queryByText("Uploading devis.pdf…")).toBeNull());
    expect(editor.getMarkdown()).toBe("text");
    expect(inserted).not.toHaveBeenCalled();
  });
});

describe("a point that is not inside a text block", () => {
  it("is moved to the end of the block before it, in the same paragraph", async () => {
    const { upload, calls } = pendingUpload();
    renderEditor(
      { upload, uploadSource: "description" },
      "![capture.png](/api/attachments/abc123)",
    );
    const { box, editor } = await editorOf();
    editor.commands.selectAll();
    paste(box, [pdf()]);
    await screen.findByText("Uploading devis.pdf…");
    calls[0]?.settle(storedPdf());
    await waitFor(() => expect(editor.getMarkdown()).toContain("devis.pdf"));
    expect(editor.getMarkdown()).toBe(
      "![capture.png](/api/attachments/abc123)[devis.pdf](/api/attachments/abc124)",
    );
  });

  it("between two paragraphs goes to the end of the first", async () => {
    const { upload, calls } = pendingUpload();
    renderEditor({ upload, uploadSource: "description" }, "a\n\nb");
    const { box, editor } = await editorOf();
    // Position 3 lies between the two paragraphs.
    pointerAt(editor, 3);
    drop(box, [pdf()]);
    calls[0]?.settle(storedPdf());
    await waitFor(() =>
      expect(editor.getMarkdown()).toBe("a[devis.pdf](/api/attachments/abc124)\n\nb"),
    );
  });

  it("gets a paragraph of its own when the document has no text block, and the placeholder lives in it", async () => {
    const { upload, calls } = pendingUpload();
    renderEditor({ upload, uploadSource: "description" }, "---");
    const { box, editor } = await editorOf();
    editor.commands.selectAll();
    paste(box, [pdf()]);
    const placeholder = await screen.findByText("Uploading devis.pdf…");
    expect(placeholder.closest("p")).not.toBeNull();
    calls[0]?.settle(storedPdf());
    await waitFor(() => expect(editor.getMarkdown()).toContain("devis.pdf"));
    expect(editor.getMarkdown()).toBe("---\n\n[devis.pdf](/api/attachments/abc124)");
  });
});

describe("an editor that is gone when the answer comes", () => {
  function tree(key: string, onInserted: () => void, upload: AttachmentsValue["upload"]) {
    return (
      <I18nextProvider i18n={i18n}>
        <ThemeProvider>
          <Toaster />
          <AttachmentsContext.Provider
            value={{ byId: new Map(), openImage: () => {}, upload, uploadSource: "description" }}
          >
            <RichTextEditor
              key={key}
              value=""
              placeholder="Write…"
              ariaLabel="Body"
              onAttachmentInserted={onInserted}
            />
          </AttachmentsContext.Provider>
        </ThemeProvider>
      </I18nextProvider>
    );
  }

  it("is not told about a file it did not receive", async () => {
    const { upload, calls } = pendingUpload();
    const inserted = vi.fn();
    const view = render(tree("one", inserted, upload));
    const { box } = await editorOf();
    paste(box, [pdf()]);
    await screen.findByText("Uploading devis.pdf…");
    view.rerender(tree("two", inserted, upload));
    // The replaced editor is destroyed a moment after.
    await new Promise((resolve) => setTimeout(resolve, 20));
    calls[0]?.settle(storedPdf());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(inserted).not.toHaveBeenCalled();
  });

  it("still says why a file was refused", async () => {
    const { upload, calls } = pendingUpload();
    const view = render(tree("one", () => {}, upload));
    const { box } = await editorOf();
    paste(box, [pdf()]);
    await screen.findByText("Uploading devis.pdf…");
    view.rerender(tree("two", () => {}, upload));
    await new Promise((resolve) => setTimeout(resolve, 20));
    calls[0]?.settle(new ApiError(413));
    expect(await screen.findByText(en.attachments.tooLarge)).toBeInTheDocument();
  });
});

describe("the extension used on its own", () => {
  it("does nothing with files until it is given a target", async () => {
    const editor = new Editor({ extensions: [StarterKit, AttachmentUpload] });
    const files = [pdf()];
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", {
      value: { files, types: ["Files"], getData: () => "" },
    });
    editor.view.dom.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    editor.destroy();
  });
});

function GrantsLoaded() {
  const grants = useQuery(capabilitiesQuery("w1"));
  return grants.isSuccess ? <p>ready</p> : null;
}

describe("with the real upload", () => {
  it("posts a pasted image with the source of the surrounding place", async () => {
    const sources: unknown[] = [];
    server.use(
      ...grantHandlers({ "task.update": "all" }),
      http.get("/api/tasks/t1/attachments", () => HttpResponse.json([])),
      http.get("/api/tasks/t1/activity", () => HttpResponse.json([])),
      http.post("/api/tasks/t1/attachments", async ({ request }) => {
        const parts = await multipartParts(request);
        sources.push(parts.find((p) => p.name === "source")?.value);
        return HttpResponse.json(dto({ id: "n1" }), { status: 201 });
      }),
    );
    await renderWithProviders(
      <ThemeProvider>
        <AttachmentsProvider taskId="t1" workspaceId="w1" authorId="u1">
          <AttachmentsSource value="description">
            <RichTextEditor value="" placeholder="Write…" ariaLabel="Body" />
          </AttachmentsSource>
          <GrantsLoaded />
        </AttachmentsProvider>
      </ThemeProvider>,
    );
    const { box, editor } = await editorOf();
    // The grants load first: until then no upload is offered.
    await screen.findByText("ready");
    paste(box, [png()]);
    await waitFor(() => expect(sources).toEqual(["description"]));
    await waitFor(() => expect(editor.getMarkdown()).toBe("![capture.png](/api/attachments/n1)"));
  });
});
