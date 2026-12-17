import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Editor } from "@tiptap/react";
import { I18nextProvider } from "react-i18next";
import { describe, expect, it, vi } from "vitest";
import i18n from "../../i18n";
import { safeHref } from "./markdown";
import { RichText } from "./rich-text";
import { RichTextEditor, type RichTextEditorProps } from "./rich-text-editor";

const wrap = (ui: React.ReactNode) => <I18nextProvider i18n={i18n}>{ui}</I18nextProvider>;

function renderEditor(props: Partial<RichTextEditorProps> = {}) {
  const onChange = vi.fn();
  const utils = render(
    wrap(
      <RichTextEditor
        value=""
        onChange={onChange}
        placeholder="Write…"
        ariaLabel="Body"
        {...props}
      />,
    ),
  );
  return { onChange, ...utils };
}

async function editorOf() {
  const box = await screen.findByRole("textbox", { name: "Body" });
  return { box, editor: (box as unknown as { editor: Editor }).editor };
}

const hrefs = (root: ParentNode) =>
  [...root.querySelectorAll("a")].map((a) => a.getAttribute("href"));

function paste(target: Element, data: Record<string, string>) {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", {
    value: {
      getData: (type: string) => data[type] ?? "",
      types: Object.keys(data),
      files: [],
      items: [],
    },
  });
  fireEvent(target, event);
}

describe("safeHref, what the URL parser alone would let through", () => {
  it.each([
    "example.com",
    "/x",
    "?a=1",
    "https://ex.fr/a\tb",
    "https://ex.fr/a\nb",
    "https://ex.fr/a b",
    "https://ex.fr/a\u007fb",
    " https://ex.fr",
    "https://ex.fr ",
    "java\tscript:alert(1)",
    "https://a b",
    "https://x\u007f",
    "https://x\u0000",
    "http://",
    "https://",
  ])("refuses %j", (href) => {
    expect(safeHref(href)).toBeNull();
  });
});

describe("links that are not absolute http, https or mailto", () => {
  it.each([
    ["relative path", "[x](/x)"],
    ["host without scheme", "[x](example.com)"],
    ["space inside", "[x](<https://ex.fr/a b>)"],
    ["javascript", "[x](javascript:alert(1))"],
  ])("RichText keeps the text of a %s but renders no anchor", async (_n, markdown) => {
    const { container } = render(wrap(<RichText markdown={markdown} />));
    await screen.findByText("x");
    expect(container.querySelector("a, [href]")).toBeNull();
  });

  it("the editor renders only the safe one as an anchor, and keeps the others' Markdown", async () => {
    renderEditor({ value: "[a](/x) [b](example.com) [c](javascript:alert(1)) [d](https://ex.fr)" });
    const { box, editor } = await editorOf();
    await waitFor(() => expect(box).toHaveTextContent("d"));
    expect(hrefs(box)).toEqual(["https://ex.fr"]);
    expect(box.querySelector("a:not([href])")).toBeNull();
    expect(editor.getMarkdown()).toBe(
      "[a](/x) [b](example.com) [c](javascript:alert(1)) [d](https://ex.fr)",
    );
  });

  it("an unsafe address is refused by the link command", async () => {
    renderEditor({ value: "hi" });
    const { editor } = await editorOf();
    editor.chain().selectAll().setLink({ href: "javascript:alert(1)" }).run();
    expect(editor.getMarkdown()).toBe("hi");
    editor.chain().selectAll().setLink({ href: "https://ex.fr" }).run();
    expect(editor.getMarkdown()).toBe("[hi](https://ex.fr)");
  });
});

describe("link attributes", () => {
  it("renders the title and the fixed target / rel, and keeps the title when saving", async () => {
    const { container, onChange } = renderEditor({ value: `[doc](https://ex.fr "the title")` });
    const link = await screen.findByRole("link", { name: "doc" });
    expect(link).toHaveAttribute("title", "the title");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(container.querySelectorAll("a")).toHaveLength(1);
    const { editor } = await editorOf();
    expect(editor.getMarkdown()).toBe(`[doc](https://ex.fr "the title")`);
    editor.commands.insertContentAt(0, "x");
    await waitFor(() => expect(onChange).toHaveBeenCalled());
  });

  it("renders no title attribute for a link without one and saves no title", async () => {
    renderEditor({ value: "[doc](https://ex.fr)" });
    const link = await screen.findByRole("link", { name: "doc" });
    expect(link.hasAttribute("title")).toBe(false);
    const { editor } = await editorOf();
    expect(editor.getMarkdown()).toBe("[doc](https://ex.fr)");
    const mark = editor.getJSON().content?.[0]?.content?.[0]?.marks?.[0];
    expect(mark?.attrs).toEqual({ href: "https://ex.fr", title: null });
  });

  it("the read-only renderer shows the title too", async () => {
    render(wrap(<RichText markdown={`[doc](https://ex.fr "tip")`} />));
    expect(await screen.findByRole("link", { name: "doc" })).toHaveAttribute("title", "tip");
  });
});

describe("no automatic link", () => {
  it("typing a URL then a space does not create a link", async () => {
    renderEditor();
    const { box, editor } = await editorOf();
    await userEvent.type(box, "see https://ex.fr now");
    await waitFor(() => expect(box).toHaveTextContent("see https://ex.fr now"));
    expect(box.querySelector("a")).toBeNull();
    expect(editor.getMarkdown()).toBe("see https://ex.fr now");
  });

  it("pasting a URL over the selected text replaces it without linking it", async () => {
    renderEditor({ value: "hi" });
    const { box, editor } = await editorOf();
    editor.commands.selectAll();
    box.focus();
    paste(box, { "text/plain": "https://ex.fr" });
    await waitFor(() => expect(box).toHaveTextContent("https://ex.fr"));
    expect(box.querySelector("a")).toBeNull();
    expect(editor.getMarkdown()).toBe("https://ex.fr");
  });
});

describe("empty-alt image", () => {
  it.each([
    ["double-quoted title", `![](https://x.fr/a.png "t")`],
    ["single-quoted title", `![](https://x.fr/a.png 't')`],
    ["longer double-quoted title", `![](https://x.fr/a.png "two words")`],
    ["longer single-quoted title", `![](https://x.fr/a.png 'two words')`],
    ["several spaces before the title", `![](https://x.fr/a.png    "t")`],
    ["space before the closing parenthesis", `![](https://x.fr/a.png )`],
    ["spaces around the URL", `![](  https://x.fr/a.png  )`],
    ["angle brackets", `![](<https://x.fr/a.png>)`],
  ])("keeps the URL as link text with a %s", async (_n, markdown) => {
    const { container } = renderEditor({ value: markdown });
    const link = await screen.findByRole("link", { name: "https://x.fr/a.png" });
    expect(link).toHaveAttribute("href", "https://x.fr/a.png");
    expect(link.hasAttribute("title")).toBe(false);
    expect(container.querySelector("img")).toBeNull();
    expect(container).toHaveTextContent(/^\s*https:\/\/x\.fr\/a\.png\s*$/);
  });

  it("handles one that follows an image with an alt on the same line", async () => {
    const { container } = renderEditor({
      value: "![alt](https://a.fr/a.png) and ![](https://b.fr/b.png)",
    });
    await screen.findByRole("link", { name: "https://b.fr/b.png" });
    expect(hrefs(container)).toEqual(["https://a.fr/a.png", "https://b.fr/b.png"]);
    expect(container).toHaveTextContent("!alt and https://b.fr/b.png");
  });

  it("handles one that follows text on the same line", async () => {
    const { container } = renderEditor({ value: "see ![](https://b.fr/b.png) here" });
    await screen.findByRole("link", { name: "https://b.fr/b.png" });
    expect(container).toHaveTextContent("see https://b.fr/b.png here");
    expect(hrefs(container)).toEqual(["https://b.fr/b.png"]);
  });
});

describe("a Markdown with no block", () => {
  it("becomes an empty document, not parsed as HTML", async () => {
    const { onChange } = renderEditor({ value: `[x]: https://ex.fr "<b>bold</b>"` });
    const { box, editor } = await editorOf();
    expect(editor.getJSON()).toEqual({ type: "doc", content: [{ type: "paragraph" }] });
    expect(editor.getMarkdown()).toBe("");
    expect(box.textContent).toBe("");
    expect(editor.isEmpty).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("is an empty document for the read-only renderer too", async () => {
    const { container } = render(wrap(<RichText markdown={`[x]: https://ex.fr "t"`} />));
    await waitFor(() => expect(container.querySelector(".ProseMirror")).not.toBeNull());
    expect(container.querySelector(".ProseMirror")?.innerHTML).toBe(
      '<p><br class="ProseMirror-trailingBreak"></p>',
    );
  });
});

describe("document structure", () => {
  it("adds no trailing paragraph after a final rule", async () => {
    renderEditor({ value: "intro\n\n---" });
    const { editor } = await editorOf();
    expect(editor.getJSON().content?.map((n) => n.type)).toEqual(["paragraph", "horizontalRule"]);
  });

  it("keeps the document as is when an edit leaves it ending with a rule", async () => {
    renderEditor({ value: "intro\n\n---" });
    const { editor } = await editorOf();
    editor.commands.insertContentAt(1, "x");
    expect(editor.getJSON().content?.map((n) => n.type)).toEqual(["paragraph", "horizontalRule"]);
    expect(editor.getMarkdown()).toBe("xintro\n\n---");
  });

  it("can indent a checklist item under the previous one", async () => {
    renderEditor({ value: "- [ ] a\n- [ ] b" });
    const { editor } = await editorOf();
    editor.commands.focus("end");
    expect(editor.commands.sinkListItem("taskItem")).toBe(true);
    expect(editor.getMarkdown()).toBe("- [ ] a\n  - [ ] b");
  });

  it("round-trips a nested checklist", async () => {
    const value = "- [ ] a\n  - [x] b\n  - [ ] c";
    renderEditor({ value });
    const { box, editor } = await editorOf();
    await waitFor(() => expect(box).toHaveTextContent("a"));
    expect(box.querySelectorAll("ul[data-type=taskList] ul[data-type=taskList] li")).toHaveLength(
      2,
    );
    expect(editor.getMarkdown()).toBe(value);
  });

  it("shows the placeholder on an empty editor, with the given text", async () => {
    const { container } = renderEditor({ value: "", placeholder: "Say something" });
    await screen.findByRole("textbox", { name: "Body" });
    await waitFor(() =>
      expect(container.querySelector("p[data-placeholder]")).toHaveAttribute(
        "data-placeholder",
        "Say something",
      ),
    );
  });

  it("shows no placeholder in the read-only renderer", async () => {
    const { container } = render(wrap(<RichText markdown="" />));
    await waitFor(() => expect(container.querySelector(".ProseMirror")).not.toBeNull());
    expect(container.querySelector("[data-placeholder]")).toBeNull();
  });
});
