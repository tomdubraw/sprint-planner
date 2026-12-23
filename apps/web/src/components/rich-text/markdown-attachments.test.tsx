import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Editor } from "@tiptap/react";
import { I18nextProvider } from "react-i18next";
import { describe, expect, it } from "vitest";
import type { AttachmentDto } from "@/api/queries/attachments";
import {
  AttachmentsContext,
  type AttachmentsValue,
} from "@/features/attachments/attachments-context";
import i18n from "../../i18n";
import { attachmentIdFromHref, isAttachmentId, safeHref } from "./markdown";
import { RichText } from "./rich-text";
import { RichTextEditor } from "./rich-text-editor";

const file = (over: Partial<AttachmentDto>): AttachmentDto => ({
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
const LISTED = new Map([
  ["abc123", file({})],
  ["abc124", file({ id: "abc124", filename: "devis.pdf", kind: "pdf", size: 340 * 1024 })],
]);

function withAttachments(ui: React.ReactNode, value: Partial<AttachmentsValue> = {}) {
  return (
    <I18nextProvider i18n={i18n}>
      <AttachmentsContext.Provider value={{ byId: LISTED, openImage: () => {}, ...value }}>
        {ui}
      </AttachmentsContext.Provider>
    </I18nextProvider>
  );
}

// ProseMirror adds an empty `img.ProseMirror-separator` after a trailing inline atom: not a picture.
const PICTURE = "img:not(.ProseMirror-separator)";

async function openEditor(value: string, over: Partial<AttachmentsValue> = {}) {
  render(
    withAttachments(
      <RichTextEditor value={value} onChange={() => {}} placeholder="Write…" ariaLabel="Body" />,
      over,
    ),
  );
  const box = await screen.findByRole("textbox", { name: "Body" });
  const editor = (box as HTMLElement & { editor?: Editor }).editor as Editor;
  return { box, editor };
}

function paste(target: Element, html: string) {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", {
    value: {
      getData: (type: string) => (type === "text/html" ? html : ""),
      types: ["text/html"],
      files: [],
      items: [],
    },
  });
  fireEvent(target, event);
}

describe("isAttachmentId", () => {
  it.each(["abc123", "a", "0", "z9"])("accepts %j", (id) => {
    expect(isAttachmentId(id)).toBe(true);
  });

  it.each(["", "ABC", "abc/x", "abc def", "abc\n", "ab-c", "abc.", "x\ny"])("refuses %j", (id) => {
    expect(isAttachmentId(id)).toBe(false);
  });

  it.each([undefined, null, 12, {}, ["abc"]])("refuses the non-string %j", (id) => {
    expect(isAttachmentId(id)).toBe(false);
  });
});

describe("attachmentIdFromHref / safeHref", () => {
  it("returns the id of an exact attachment path only", () => {
    expect(attachmentIdFromHref("/api/attachments/abc123")).toBe("abc123");
    expect(attachmentIdFromHref("/api/attachments/abc123\n")).toBeNull();
    expect(attachmentIdFromHref("x/api/attachments/abc123")).toBeNull();
    expect(attachmentIdFromHref("/api/attachments/")).toBeNull();
  });

  it("safeHref keeps an attachment path and refuses a path that is not exactly one", () => {
    expect(safeHref("/api/attachments/abc123")).toBe("/api/attachments/abc123");
    expect(safeHref("/api/attachments/abc/def")).toBeNull();
    expect(safeHref("/api/attachments/ABC")).toBeNull();
    expect(safeHref("https://ex.fr")).toBe("https://ex.fr");
  });
});

describe("attachment image in Markdown", () => {
  it("is a picture inside its own paragraph, and is saved as read", async () => {
    const { box, editor } = await openEditor("![capture.png](/api/attachments/abc123)");
    await waitFor(() => expect(box.querySelector(PICTURE)).not.toBeNull());
    expect(editor.getJSON().content).toEqual([
      {
        type: "paragraph",
        content: [{ type: "attachmentImage", attrs: { id: "abc123", alt: "capture.png" } }],
      },
    ]);
    expect(editor.getMarkdown()).toBe("![capture.png](/api/attachments/abc123)");
  });

  it.each([
    ['![x](/api/attachments/abc123 "t")', "double-quoted title"],
    ['![x](/api/attachments/abc123 "two words")', "long double-quoted title"],
    ["![x](/api/attachments/abc123 't')", "single-quoted title"],
    ["![x](/api/attachments/abc123 'two words')", "long single-quoted title"],
    ['![x](/api/attachments/abc123    "t")', "title after several spaces"],
    ['![x](/api/attachments/abc123 ""  )', "empty title"],
    ["![x](/api/attachments/abc123 '')", "empty single-quoted title"],
    ["![x](/api/attachments/abc123  )", "trailing spaces"],
  ])("%s (%s) is a picture saved without its title", async (markdown) => {
    const { box, editor } = await openEditor(markdown);
    await waitFor(() => expect(box.querySelector(PICTURE)).not.toBeNull());
    expect(editor.getMarkdown()).toBe("![x](/api/attachments/abc123)");
  });

  it("only treats an image as an attachment when the reference starts the image", async () => {
    const { box, editor } = await openEditor(
      "![a](https://ex.fr/p.png) ![b](/api/attachments/abc123)",
    );
    await waitFor(() => expect(box.querySelector(PICTURE)).not.toBeNull());
    expect(box.querySelectorAll(PICTURE)).toHaveLength(1);
    expect(box.querySelector(PICTURE)).toHaveAttribute("alt", "b");
    expect(editor.getMarkdown()).toBe(
      "[a](https://ex.fr/p.png) ![b](/api/attachments/abc123)".replace("[a]", "\\![a]"),
    );
  });

  it("an image whose id carries extra characters is no picture", async () => {
    const { box, editor } = await openEditor("![x](/api/attachments/abc123_)");
    await waitFor(() => expect(box).toHaveTextContent("x"));
    expect(box.querySelector(PICTURE)).toBeNull();
    expect(JSON.stringify(editor.getJSON())).not.toContain("attachmentImage");
  });

  it("keeps the text around the picture in the same paragraph", async () => {
    const markdown = "see ![a](/api/attachments/abc123) here";
    const { box, editor } = await openEditor(markdown);
    await waitFor(() => expect(box.querySelector(PICTURE)).not.toBeNull());
    expect(editor.getJSON().content).toHaveLength(1);
    expect(editor.getMarkdown()).toBe(markdown);
  });

  it("renders the picture in a span, never a block inside the paragraph", async () => {
    const { box } = await openEditor("![a](/api/attachments/abc123)");
    await waitFor(() => expect(box.querySelector(PICTURE)).not.toBeNull());
    expect(box.querySelector("p div")).toBeNull();
    expect(box.querySelector("p > span")).not.toBeNull();
  });
});

describe("alt text in the Markdown a picture saves", () => {
  async function insertImage(attrs: Record<string, unknown>) {
    const { box, editor } = await openEditor("hi", { byId: undefined });
    editor.commands.insertContent({ type: "attachmentImage", attrs });
    await waitFor(() => expect(box.querySelector("p > span")).not.toBeNull());
    return editor;
  }

  it("escapes brackets and backslashes and folds line breaks into one space", async () => {
    const editor = await insertImage({ id: "abc123", alt: "a\n\nb\r\nc [d] e\\f" });
    expect(editor.getMarkdown()).toBe("![a b c \\[d\\] e\\\\f](/api/attachments/abc123)hi");
  });

  it("saves an empty alt for a picture without one", async () => {
    const editor = await insertImage({ id: "abc123" });
    expect(editor.getJSON().content?.[0]?.content?.[0]).toEqual({
      type: "attachmentImage",
      attrs: { id: "abc123", alt: "" },
    });
    expect(editor.getMarkdown()).toBe("![](/api/attachments/abc123)hi");
  });

  it("a picture inserted with no attribute has an empty id and alt, and is not saved", async () => {
    const editor = await insertImage({});
    expect(editor.getJSON().content?.[0]?.content?.[0]).toEqual({
      type: "attachmentImage",
      attrs: { id: "", alt: "" },
    });
    expect(editor.getMarkdown()).toBe("hi");
  });

  it.each(["abc/x", "abc def", "abc\n"])("an id like %j is not saved at all", async (id) => {
    const editor = await insertImage({ id, alt: "x" });
    expect(editor.getMarkdown()).toBe("hi");
  });

  it("a non-text id is not saved at all", async () => {
    const editor = await insertImage({ id: 42, alt: "x" });
    expect(editor.getMarkdown()).toBe("hi");
  });
});

describe("HTML of an attachment picture", () => {
  it("is an img with the attachment path and the alt, and nothing else", async () => {
    const { box, editor } = await openEditor("![x y](/api/attachments/abc123)");
    await waitFor(() => expect(box.querySelector(PICTURE)).not.toBeNull());
    expect(editor.getHTML()).toBe('<p><img alt="x y" src="/api/attachments/abc123"></p>');
  });

  it("is an empty marked span when the id is not an attachment id", async () => {
    const { box, editor } = await openEditor("hi", { byId: undefined });
    editor.commands.insertContent({ type: "attachmentImage", attrs: { id: "../x", alt: "x" } });
    await waitFor(() => expect(box.querySelector("p > span")).not.toBeNull());
    expect(editor.getHTML()).toBe('<p><span data-invalid-attachment=""></span>hi</p>');
  });
});

describe("pasted attachment images", () => {
  async function pasted(html: string) {
    const { box, editor } = await openEditor("");
    box.focus();
    paste(box, html);
    return { box, editor };
  }

  it("keeps the alt of the picture", async () => {
    const { box, editor } = await pasted('<img src="/api/attachments/abc123" alt="my alt">');
    await waitFor(() => expect(box.querySelector(PICTURE)).not.toBeNull());
    expect(editor.getMarkdown()).toBe("![my alt](/api/attachments/abc123)");
  });

  it("gives an empty alt to a picture that had none", async () => {
    const { box, editor } = await pasted('<img src="/api/attachments/abc123">');
    await waitFor(() => expect(box.querySelector(PICTURE)).not.toBeNull());
    expect(editor.getMarkdown()).toBe("![](/api/attachments/abc123)");
  });

  it.each([
    '<img src="/api/attachments/abc123x/y" alt="x">',
    '<img src="/api/attachments/ABC" alt="x">',
    '<img src="/api/attachments/" alt="x">',
  ])("%s gives no picture", async (html) => {
    const { box, editor } = await pasted(`<p>keep</p>${html}`);
    await waitFor(() => expect(box).toHaveTextContent("keep"));
    expect(box.querySelector(PICTURE)).toBeNull();
    expect(editor.getMarkdown()).toBe("keep");
  });
});

describe("attachment link in the editor", () => {
  it("is shown with a size and saved as read, and a plain link shows neither", async () => {
    const markdown = "[devis.pdf](/api/attachments/abc124) [site](https://ex.fr)";
    const { box, editor } = await openEditor(markdown);
    await waitFor(() => expect(box).toHaveTextContent("340 KB"));
    const [attachment, plain] = box.querySelectorAll("a");
    expect(attachment).toHaveAttribute("href", "/api/attachments/abc124");
    expect(attachment?.querySelector("svg")).not.toBeNull();
    expect(plain).toHaveAttribute("href", "https://ex.fr");
    expect(plain?.querySelector("svg")).toBeNull();
    expect(plain).not.toHaveTextContent("KB");
    expect(editor.getMarkdown()).toBe(markdown);
  });

  it("is rendered inside the paragraph in a span, not a block", async () => {
    const { box } = await openEditor("[devis.pdf](/api/attachments/abc124)");
    await waitFor(() => expect(box).toHaveTextContent("340 KB"));
    expect(box.querySelector("p > span > a")).not.toBeNull();
  });

  it("the picture and link are rendered the same way by the reader", async () => {
    render(
      withAttachments(
        <RichText
          markdown={"![capture.png](/api/attachments/abc123) [devis.pdf](/api/attachments/abc124)"}
        />,
      ),
    );
    expect(await screen.findByRole("img", { name: "capture.png" })).toHaveAttribute(
      "src",
      "/api/attachments/abc123",
    );
    expect(await screen.findByRole("link", { name: /devis\.pdf/ })).toHaveTextContent("340 KB");
  });
});

describe("document structure", () => {
  it("turns a paragraph holding only a non-breaking space into an empty paragraph", async () => {
    const { editor } = await openEditor("a\n\n&nbsp;\n\nb");
    await waitFor(() => expect(editor.getJSON().content).toHaveLength(3));
    expect(editor.getJSON().content?.[1]).toStrictEqual({ type: "paragraph" });
  });

  it("shows the placeholder in an empty editor", async () => {
    const { box } = await openEditor("");
    await waitFor(() =>
      expect(box.querySelector("p")).toHaveAttribute("data-placeholder", "Write…"),
    );
  });

  it("opens a read-only text without a placeholder", async () => {
    const { container } = render(withAttachments(<RichText markdown="hello **you**" />));
    expect(await screen.findByText("you")).toBeInTheDocument();
    expect(container.querySelector("strong")).not.toBeNull();
  });
});
