import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import { describe, expect, it, vi } from "vitest";
import i18n from "../../i18n";
import en from "../../i18n/en-US.json";
import fr from "../../i18n/fr-FR.json";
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

/** Every href / src in the DOM: none may carry a script or data URL. */
function urls(root: ParentNode) {
  return [...root.querySelectorAll("[href], [src]")].map(
    (el) => el.getAttribute("href") ?? el.getAttribute("src") ?? "",
  );
}

const DEFINITION_ONLY = `[x]: https://ex.fr "<b>bold</b><a href='https://evil.example' target='_self'>click</a><h1>big</h1>"`;
const IMAGE_DOC = "intro\n\n![shot](https://ex.fr/a.png)\n\noutro";

const HTML_ATTACK = "<img src=x onerror=alert(1)>";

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

function caretAtEnd(box: HTMLElement) {
  const range = document.createRange();
  range.selectNodeContents(box.lastElementChild ?? box);
  range.collapse(false);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

describe("safeHref", () => {
  it.each(["https://ex.fr/a?b=1", "http://ex.fr", "mailto:a@ex.fr"])("allows %s", (href) => {
    expect(safeHref(href)).toBe(href);
  });
  it.each([
    "javascript:alert(1)",
    "JavaScript:alert(1)",
    " javascript:alert(1)",
    "java\nscript:alert(1)",
    "data:text/html;base64,AAAA",
    "vbscript:x",
    "//ex.fr",
    "/relative",
    "",
  ])("refuses %j", (href) => {
    expect(safeHref(href)).toBeNull();
  });
});

describe("RichText", () => {
  it("renders bold and an external link opening in a new tab", async () => {
    render(wrap(<RichText markdown="**gras** et [lien](https://ex.fr)" />));
    const strong = await screen.findByText("gras");
    expect(strong.tagName).toBe("STRONG");
    const link = screen.getByRole("link", { name: "lien" });
    expect(link).toHaveAttribute("href", "https://ex.fr");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("shows raw HTML as text and creates no element from it", async () => {
    const { container } = render(
      wrap(
        <RichText
          markdown={`${HTML_ATTACK}\n\nhello <script>alert(2)</script> <b onclick="x()">bold?</b>`}
        />,
      ),
    );
    await screen.findByText(/hello/);
    expect(container.querySelector("img, script, b, [onerror], [onclick]")).toBeNull();
    expect(container).toHaveTextContent("<img src=x onerror=alert(1)>");
    expect(container).toHaveTextContent("<script>alert(2)</script>");
  });

  it("keeps the text of a javascript: link but drops its href", async () => {
    render(wrap(<RichText markdown="[click](javascript:alert(1)) and [d](data:text/html,x)" />));
    const text = await screen.findByText(/click/);
    expect(text).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(urls(document.body)).toEqual([]);
  });

  it("keeps mailto links and refuses a raw <a href=javascript:> too", async () => {
    render(
      wrap(<RichText markdown={`[me](mailto:a@ex.fr) <a href="javascript:alert(1)">raw</a>`} />),
    );
    expect(await screen.findByRole("link", { name: "me" })).toHaveAttribute(
      "href",
      "mailto:a@ex.fr",
    );
    expect(urls(document.body)).toEqual(["mailto:a@ex.fr"]);
    expect(document.body).toHaveTextContent('<a href="javascript:alert(1)">raw</a>');
  });

  it("does not turn a definition-only Markdown into HTML", async () => {
    const { container } = render(wrap(<RichText markdown={DEFINITION_ONLY} />));
    await new Promise((r) => setTimeout(r, 50));
    expect(container.querySelector("strong, h1, a, b")).toBeNull();
  });

  it("renders an image as text with a link, never as an element", async () => {
    const { container } = render(wrap(<RichText markdown={IMAGE_DOC} />));
    await screen.findByText(/outro/);
    expect(container.querySelector("img")).toBeNull();
    expect(urls(container)).toEqual(["https://ex.fr/a.png"]);
  });

  it.each([
    ["en-US", en.richText.checkboxLabel],
    ["fr-FR", fr.richText.checkboxLabel],
  ])("labels checklist checkboxes in %s", async (lang, label) => {
    await i18n.changeLanguage(lang);
    render(wrap(<RichText markdown="- [ ] todo" />));
    const box = await screen.findByRole("checkbox");
    expect(box).toHaveAttribute("aria-label", label.replace("{{text}}", "todo"));
    expect(box.getAttribute("aria-label")).not.toMatch(/Task item/);
    await i18n.changeLanguage("en-US");
  });

  // RICH_TEXT_CLASSES lays a checklist item out on one line through li[data-type=taskItem];
  // TipTap's node view only sets data-checked, so the item must carry the hook itself.
  it("marks checklist items with the hook the typography lays out on one line", async () => {
    const { container } = render(wrap(<RichText markdown={"- [ ] Valider"} />));
    await screen.findByText("Valider");
    expect(
      container.querySelector("ul[data-type=taskList] > li[data-type=taskItem]"),
    ).not.toBeNull();
    const editor = renderEditor({ value: "- [x] Livrer" });
    await within(editor.container).findByText("Livrer");
    expect(
      editor.container.querySelector("ul[data-type=taskList] > li[data-type=taskItem]"),
    ).not.toBeNull();
  });

  // Screen readers would announce every comment as an empty, read-only text field.
  it("is not exposed as a text field", async () => {
    render(wrap(<RichText markdown="hello" />));
    await screen.findByText("hello");
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("is not editable and has no toolbar", async () => {
    const { container } = render(wrap(<RichText markdown="hello" />));
    await screen.findByText("hello");
    expect(container.querySelector("[contenteditable=true]")).toBeNull();
    expect(screen.queryByRole("toolbar")).not.toBeInTheDocument();
  });
});

describe("RichTextEditor", () => {
  it("never interprets raw HTML in the initial value", async () => {
    const { container, onChange } = renderEditor({
      value: `${HTML_ATTACK}\n\n[x](javascript:alert(1)) <a href="javascript:alert(1)">y</a>`,
    });
    await screen.findByRole("textbox", { name: "Body" });
    expect(container.querySelector("img, script, [onerror]")).toBeNull();
    expect(urls(container)).toEqual([]);
    expect(container).toHaveTextContent("<img src=x onerror=alert(1)>");
    expect(container).toHaveTextContent('<a href="javascript:alert(1)">y</a>');
    expect(onChange).not.toHaveBeenCalled();
  });

  it("never interprets pasted HTML and rebuilds links with fixed attributes", async () => {
    const { container } = renderEditor();
    const box = await screen.findByRole("textbox", { name: "Body" });
    box.focus();
    paste(box, {
      "text/html":
        `<p>hi</p>${HTML_ATTACK}` +
        `<a href="javascript:alert(1)" target="_self" rel="opener" class="evil">evil</a> ` +
        `<a href="https://ok.example" target="_self" rel="opener" class="evil" onclick="x()">fine</a>`,
      "text/plain": "hi",
    });
    await waitFor(() => expect(box).toHaveTextContent("evil"));
    expect(container.querySelector("img, [onerror], [onclick], .evil")).toBeNull();
    expect(urls(container)).toEqual(["https://ok.example"]);
    const link = screen.getByRole("link", { name: "fine" });
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(container.querySelectorAll("a")).toHaveLength(1);
  });

  it("pastes plain text containing HTML as text", async () => {
    const { container, onChange } = renderEditor();
    const box = await screen.findByRole("textbox", { name: "Body" });
    box.focus();
    paste(box, { "text/plain": HTML_ATTACK });
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(container.querySelector("img, [onerror]")).toBeNull();
    expect(box).toHaveTextContent("<img src=x onerror=alert(1)>");
    expect(onChange.mock.lastCall?.[0]).not.toMatch(/javascript:/);
  });

  it("emits Markdown when formatting the selected text", async () => {
    const { onChange } = renderEditor();
    const box = await screen.findByRole("textbox", { name: "Body" });
    await userEvent.type(box, "hi");
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith("hi"));
    const bold = screen.getByRole("button", { name: en.richText.bold });
    expect(bold).toHaveAttribute("aria-pressed", "false");
    await userEvent.keyboard("{Control>}a{/Control}");
    await userEvent.click(bold);
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith("**hi**"));
    await waitFor(() => expect(bold).toHaveAttribute("aria-pressed", "true"));
    await userEvent.click(bold);
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith("hi"));
    expect(bold).toHaveAttribute("aria-pressed", "false");
  });

  it("exposes every toolbar action as a labelled toggle button", async () => {
    renderEditor();
    const toolbar = await screen.findByRole("toolbar", { name: en.richText.toolbar });
    for (const key of [
      "bold",
      "italic",
      "strike",
      "code",
      "heading",
      "bulletList",
      "orderedList",
      "taskList",
      "quote",
      "codeBlock",
      "link",
    ] as const) {
      const button = await screen.findByRole("button", { name: en.richText[key] });
      expect(toolbar).toContainElement(button);
      expect(button).toHaveAttribute("aria-pressed");
    }
  });

  it("submits on Ctrl+Enter and cancels on Escape", async () => {
    const onSubmit = vi.fn();
    const onCancel = vi.fn();
    renderEditor({ onSubmit, onCancel, value: "draft" });
    const box = await screen.findByRole("textbox", { name: "Body" });
    await userEvent.click(box);
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith("draft");
    expect(onCancel).not.toHaveBeenCalled();
    await userEvent.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("does not report a change for Markdown that merely normalises differently", async () => {
    const value = "* a\n* b\n\n1) x\n\n__strong__ and *em*\n\n***";
    const { onChange } = renderEditor({ value });
    const box = await screen.findByRole("textbox", { name: "Body" });
    await userEvent.click(box);
    await userEvent.tab();
    await new Promise((r) => setTimeout(r, 50));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("reports the original Markdown, not its normalised form, when an edit is undone", async () => {
    const { onChange } = renderEditor({ value: "* a\n* b" });
    const box = await screen.findByRole("textbox", { name: "Body" });
    await userEvent.click(box);
    caretAtEnd(box);
    await userEvent.keyboard("x");
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    expect(onChange.mock.lastCall?.[0]).toContain("bx");
    await userEvent.keyboard("{Backspace}");
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith("* a\n* b"));
  });

  it("autofocuses when asked", async () => {
    renderEditor({ autoFocus: true });
    const box = await screen.findByRole("textbox", { name: "Body" });
    await waitFor(() => expect(box).toHaveFocus());
  });

  it("does not turn a definition-only Markdown into HTML", async () => {
    const { container } = renderEditor({ value: DEFINITION_ONLY });
    await screen.findByRole("textbox", { name: "Body" });
    await new Promise((r) => setTimeout(r, 50));
    expect(container.querySelector("strong, h1, a, b")).toBeNull();
  });

  it("keeps an image-only paragraph as valid blocks and saves its Markdown", async () => {
    const { onChange } = renderEditor({ value: IMAGE_DOC });
    const box = await screen.findByRole("textbox", { name: "Body" });
    await waitFor(() => expect(box).toHaveTextContent("outro"));
    expect(
      [...box.childNodes].every((n) => n.nodeType === 1 && (n as Element).tagName === "P"),
    ).toBe(true);
    expect(box.querySelector("img")).toBeNull();
    await userEvent.click(box);
    caretAtEnd(box);
    await userEvent.keyboard("{Enter}x");
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(onChange.mock.lastCall?.[0]).toBe(
      "intro\n\n\\![shot](https://ex.fr/a.png)\n\noutro\n\nx",
    );
  });

  it.each([
    ["autolink", "<javascript:alert(1)>"],
    ["reference link", "[x][r]\n\n[r]: javascript:alert(1)"],
  ])("drops the href of a %s to a script URL", async (_name, markdown) => {
    const { container } = renderEditor({ value: markdown });
    await screen.findByRole("textbox", { name: "Body" });
    await new Promise((r) => setTimeout(r, 50));
    expect(urls(container)).toEqual([]);
  });

  it("opens a safe link in a new tab on Ctrl+click only", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    renderEditor({ value: "[doc](https://ex.fr/doc)" });
    const link = await screen.findByRole("link", { name: "doc" });
    await userEvent.click(link);
    expect(open).not.toHaveBeenCalled();
    fireEvent.click(link, { ctrlKey: true });
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith("https://ex.fr/doc", "_blank", "noopener,noreferrer");
    open.mockRestore();
  });

  it.each([
    ["a linked image", "[![alt](https://ex.fr/i.png)](https://ex.fr)", ["https://ex.fr"]],
    ["a nested link", "[a [b](https://x.fr) c](https://y.fr)", ["https://y.fr"]],
  ])("builds a valid document with a single link for %s", async (_name, markdown, hrefs) => {
    const { container } = renderEditor({ value: markdown });
    const box = await screen.findByRole("textbox", { name: "Body" });
    await waitFor(() => expect(box.textContent).not.toBe(""));
    const doc = (box as unknown as { editor: { state: { doc: { check(): void } } } }).editor.state
      .doc;
    expect(() => doc.check()).not.toThrow();
    expect(urls(container)).toEqual(hrefs);
    expect(container.querySelector("a a")).toBeNull();
  });

  it("keeps the URL of an image with an empty alt as link text", async () => {
    const { container } = renderEditor({ value: "![](https://ex.fr/a.png)" });
    const link = await screen.findByRole("link", { name: "https://ex.fr/a.png" });
    expect(link).toHaveAttribute("href", "https://ex.fr/a.png");
    expect(container.querySelector("img")).toBeNull();
  });
});
