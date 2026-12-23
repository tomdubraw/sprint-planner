import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Editor } from "@tiptap/react";
import { I18nextProvider } from "react-i18next";
import { describe, expect, it, vi } from "vitest";
import type { AttachmentDto } from "@/api/queries/attachments";
import {
  AttachmentsContext,
  type AttachmentsValue,
} from "@/features/attachments/attachments-context";
import i18n from "../../i18n";
import { attachmentIdFromHref, safeHref } from "./markdown";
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

async function editorOf() {
  const box = await screen.findByRole("textbox", { name: "Body" });
  const editor = (box as HTMLElement & { editor?: Editor }).editor as Editor;
  return { box, editor };
}

describe("attachmentIdFromHref / safeHref", () => {
  it("returns the id of an exact attachment path only", () => {
    expect(attachmentIdFromHref("/api/attachments/abc123")).toBe("abc123");
    expect(attachmentIdFromHref("/api/attachments/ABC")).toBeNull();
    expect(attachmentIdFromHref("/api/attachments/../users")).toBeNull();
    expect(attachmentIdFromHref("/api/attachments/")).toBeNull();
    expect(attachmentIdFromHref("/api/attachments/abc/def")).toBeNull();
    expect(attachmentIdFromHref("/api/attachments/abc?x=1")).toBeNull();
    expect(attachmentIdFromHref("/api/attachments/abc\n")).toBeNull();
    expect(attachmentIdFromHref("https://ex.fr/api/attachments/abc")).toBeNull();
    expect(attachmentIdFromHref("javascript:alert(1)")).toBeNull();
  });

  it("safeHref accepts an attachment path and still refuses other relative paths", () => {
    expect(safeHref("/api/attachments/abc")).not.toBeNull();
    expect(safeHref("/api/other")).toBeNull();
    expect(safeHref("/api/attachments/ABC")).toBeNull();
  });
});

describe("attachment image", () => {
  it("renders the image and opens it full screen on click", async () => {
    const openImage = vi.fn();
    render(
      withAttachments(<RichText markdown="![capture.png](/api/attachments/abc123)" />, {
        openImage,
      }),
    );
    const img = await screen.findByRole("img", { name: "capture.png" });
    expect(img).toHaveAttribute("src", "/api/attachments/abc123");
    fireEvent.click(img);
    expect(openImage).toHaveBeenCalledWith("abc123");
  });

  it.each([
    "![x](https://ex.fr/p.png)",
    "![x](/api/attachments/../users)",
    "![x](/api/attachments/ABC)",
    "![x](javascript:alert(1))",
  ])("%s is not an image, in the renderer or the editor", async (markdown) => {
    const { container, unmount } = render(withAttachments(<RichText markdown={markdown} />));
    await screen.findByText(/x/);
    expect(container.querySelector("img")).toBeNull();
    unmount();

    const view = render(
      withAttachments(
        <RichTextEditor value={markdown} onChange={() => {}} placeholder="" ariaLabel="Body" />,
      ),
    );
    const { box, editor } = await editorOf();
    await waitFor(() => expect(box).toHaveTextContent("x"));
    expect(view.container.querySelector("img")).toBeNull();
    expect(JSON.stringify(editor.getJSON())).not.toContain("attachmentImage");
    expect(editor.getMarkdown()).not.toMatch(/^!\[x\]\(\/api\/attachments\/[a-z0-9]+\)$/);
  });

  it("shows a deleted notice for an id missing from the loaded list", async () => {
    render(withAttachments(<RichText markdown="![gone.png](/api/attachments/zzz999)" />));
    expect(await screen.findByText("File deleted")).toBeInTheDocument();
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("renders the image while the list is not loaded", async () => {
    render(
      withAttachments(<RichText markdown="![capture.png](/api/attachments/abc123)" />, {
        byId: undefined,
      }),
    );
    expect(await screen.findByRole("img", { name: "capture.png" })).toBeInTheDocument();
    expect(screen.queryByText("File deleted")).toBeNull();
  });

  it("shows a deleted notice when the image fails to load", async () => {
    render(withAttachments(<RichText markdown="![capture.png](/api/attachments/abc123)" />));
    fireEvent.error(await screen.findByRole("img", { name: "capture.png" }));
    expect(await screen.findByText("File deleted")).toBeInTheDocument();
    expect(screen.queryByRole("img")).toBeNull();
  });
});

describe("attachment link", () => {
  it("opens in a new tab and shows the name and the size", async () => {
    render(withAttachments(<RichText markdown="[devis.pdf](/api/attachments/abc124)" />));
    const link = await screen.findByRole("link", { name: /devis\.pdf/ });
    expect(link).toHaveAttribute("href", "/api/attachments/abc124");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveTextContent("devis.pdf");
    expect(link).toHaveTextContent("340 KB");
  });

  it("writes the size the French way in French", async () => {
    await i18n.changeLanguage("fr-FR");
    try {
      render(withAttachments(<RichText markdown="[devis.pdf](/api/attachments/abc124)" />));
      const link = await screen.findByRole("link", { name: /devis\.pdf/ });
      expect(link).toHaveTextContent(/340\sKo/);
    } finally {
      await i18n.changeLanguage("en-US");
    }
  });

  it("omits the size while the list is not loaded", async () => {
    render(
      withAttachments(<RichText markdown="[devis.pdf](/api/attachments/abc124)" />, {
        byId: undefined,
      }),
    );
    const link = await screen.findByRole("link", { name: /devis\.pdf/ });
    expect(link).not.toHaveTextContent("KB");
  });

  it("shows a deleted notice instead of a link for an id missing from the list", async () => {
    render(withAttachments(<RichText markdown="[old.pdf](/api/attachments/zzz999)" />));
    expect(await screen.findByText("File deleted")).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
  });
});

describe("Markdown round trip", () => {
  it("saves an attachment image and link exactly as read", async () => {
    const markdown =
      "intro ![capture.png](/api/attachments/abc123) and [devis.pdf](/api/attachments/abc124)";
    render(
      withAttachments(
        <RichTextEditor value={markdown} onChange={() => {}} placeholder="" ariaLabel="Body" />,
      ),
    );
    const { box, editor } = await editorOf();
    await waitFor(() => expect(box.querySelector("img")).not.toBeNull());
    expect(editor.getMarkdown()).toBe(markdown);
  });
});

describe("image inserted with an invalid id", () => {
  it.each(["../users", "ABC", ""])(
    "id %j never yields an img nor an image in the Markdown",
    async (id) => {
      render(
        withAttachments(
          <RichTextEditor value="hi" onChange={() => {}} placeholder="" ariaLabel="Body" />,
          { byId: undefined },
        ),
      );
      const { box, editor } = await editorOf();
      editor.commands.insertContent({ type: "attachmentImage", attrs: { id, alt: "x" } });
      await waitFor(() => expect(box.textContent).toContain("File deleted"));
      expect(box.querySelector(PICTURE)).toBeNull();
      expect(editor.getMarkdown()).not.toContain("/api/attachments");
      expect(editor.getHTML()).not.toContain("<img");
    },
  );
});

describe("Markdown round trip of the alt and title", () => {
  async function roundTrip(markdown: string) {
    render(
      withAttachments(
        <RichTextEditor value={markdown} onChange={() => {}} placeholder="" ariaLabel="Body" />,
      ),
    );
    const { box, editor } = await editorOf();
    await waitFor(() => expect(box.querySelector(PICTURE)).not.toBeNull());
    return { box, editor };
  }

  it.each([
    "![a  b](/api/attachments/abc123)",
    "![a \\] b](/api/attachments/abc123)",
    "![back\\\\slash](/api/attachments/abc123)",
    "![ lead](/api/attachments/abc123)",
  ])("keeps %s as written", async (markdown) => {
    const { editor } = await roundTrip(markdown);
    expect(editor.getMarkdown()).toBe(markdown);
  });

  it("keeps the reference of an image with a title, dropping the title", async () => {
    const { box, editor } = await roundTrip('![x](/api/attachments/abc123 "t")');
    expect(box.querySelector(PICTURE)).toHaveAttribute("src", "/api/attachments/abc123");
    expect(editor.getMarkdown()).toBe("![x](/api/attachments/abc123)");
  });
});

describe("pasted HTML", () => {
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
  async function pasted(html: string) {
    render(
      withAttachments(
        <RichTextEditor value="" onChange={() => {}} placeholder="" ariaLabel="Body" />,
      ),
    );
    const { box, editor } = await editorOf();
    box.focus();
    paste(box, html);
    return { box, editor };
  }

  it("keeps an attachment image and none of its other attributes", async () => {
    const { box, editor } = await pasted(
      '<img src="/api/attachments/abc123" alt="x" onerror="alert(1)" style="width:9999px" class="evil">',
    );
    await waitFor(() => expect(box.querySelector(PICTURE)).not.toBeNull());
    const img = box.querySelector(PICTURE) as HTMLImageElement;
    expect(img.getAttribute("src")).toBe("/api/attachments/abc123");
    expect(img.getAttribute("onerror")).toBeNull();
    expect(img.getAttribute("style")).toBeNull();
    expect(box.querySelector("[onerror], [style*='9999']")).toBeNull();
    expect(editor.getMarkdown()).toBe("![x](/api/attachments/abc123)");
  });

  it.each([
    '<img src="https://ex.fr/p.png">',
    '<img src="/api/attachments/../users">',
    '<img src="/api/attachments/ABC">',
  ])("%s gives no img", async (html) => {
    const { box, editor } = await pasted(`<p>keep</p>${html}`);
    await waitFor(() => expect(box).toHaveTextContent("keep"));
    expect(box.querySelector(PICTURE)).toBeNull();
    expect(editor.getMarkdown()).not.toContain("!");
  });
});
