import { useQuery } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import { attachmentsQuery } from "../../api/queries/attachments";
import { capabilitiesQuery } from "../../api/queries/capabilities";
import { Toaster } from "../../components/ui/sonner";
import en from "../../i18n/en-US.json";
import fr from "../../i18n/fr-FR.json";
import { grantHandlers } from "../../test/fixtures";
import { multipartParts } from "../../test/multipart";
import { renderWithProviders } from "../../test/render-with-providers";
import { server } from "../../test/setup";
import { ThemeProvider } from "../../theme/theme-provider";
import { meQuery } from "../auth/me";
import {
  AttachmentsContext,
  AttachmentsProvider,
  AttachmentsSource,
  useAttachments,
} from "./attachments-context";
import { AttachmentsSection } from "./attachments-section";

type Dto = {
  id: string;
  taskId: string;
  source: "description" | "comment";
  uploaderId: string;
  uploaderIsSuperAdmin: boolean;
  filename: string;
  kind: "image" | "pdf" | "file";
  mimeType: string;
  size: number;
  createdAt: string;
  canDelete: boolean;
};

const image: Dto = {
  id: "a1",
  taskId: "t1",
  source: "description",
  uploaderId: "u1",
  uploaderIsSuperAdmin: false,
  filename: "capture.png",
  kind: "image",
  mimeType: "image/png",
  size: 340 * 1024,
  createdAt: "2026-12-01T10:00:00.000Z",
  canDelete: true,
};
const pdf: Dto = {
  ...image,
  id: "a2",
  source: "comment",
  uploaderId: "u2",
  filename: "devis.pdf",
  kind: "pdf",
  mimeType: "application/pdf",
  size: 2 * 1024 * 1024,
  canDelete: false,
};

/** Shown once the grants, the user and the list have loaded: "nothing shows" is then a real absence. */
function Ready() {
  const grants = useQuery(capabilitiesQuery("w1"));
  const me = useQuery(meQuery);
  const list = useQuery(attachmentsQuery("t1"));
  return grants.isSuccess && me.isSuccess && list.isSuccess ? <p>ready</p> : null;
}

// `me` is u1; the task was written by u1.
function setup(
  grants: Record<string, string>,
  initial: Dto[],
  authorId = "u1",
  failures: { post?: number; delete?: number } = {},
) {
  const files = initial.map((f) => ({ ...f }));
  const calls = { posts: [] as { source: unknown; sentFile: boolean }[], deleted: [] as string[] };
  server.use(
    ...grantHandlers(grants),
    http.get("/api/workspaces/w1/members", () =>
      HttpResponse.json([
        { userId: "u1", name: "Olivia", image: null, roleKey: "editor", projectAccess: "all" },
        { userId: "u2", name: "Marie", image: null, roleKey: "editor", projectAccess: "all" },
      ]),
    ),
    http.get("/api/tasks/t1/attachments", () => HttpResponse.json(files)),
    http.get("/api/tasks/t1/activity", () => HttpResponse.json([])),
    http.post("/api/tasks/t1/attachments", async ({ request }) => {
      if (failures.post)
        return HttpResponse.json(
          { error: { code: "x", message: "no" } },
          { status: failures.post },
        );
      const parts = await multipartParts(request);
      const sent = parts.find((part) => part.name === "file");
      // Under jsdom the multipart filename and content are lost: only the field is observable.
      const filename = "notes.txt";
      calls.posts.push({
        source: parts.find((part) => part.name === "source")?.value,
        sentFile: sent !== undefined,
      });
      const created: Dto = { ...image, id: "n1", filename, source: "description" };
      files.push(created);
      return HttpResponse.json(created, { status: 201 });
    }),
    http.delete("/api/attachments/:id", ({ params }) => {
      calls.deleted.push(String(params.id));
      if (failures.delete) {
        // 404: the file is already gone for everyone.
        if (failures.delete === 404)
          files.splice(
            files.findIndex((f) => f.id === params.id),
            1,
          );
        return HttpResponse.json(
          { error: { code: "x", message: "no" } },
          { status: failures.delete },
        );
      }
      files.splice(
        files.findIndex((f) => f.id === params.id),
        1,
      );
      return new HttpResponse(null, { status: 204 });
    }),
  );
  return {
    calls,
    render: (lang: "en-US" | "fr-FR" = "en-US") =>
      renderWithProviders(
        <ThemeProvider>
          <Toaster />
          <AttachmentsProvider taskId="t1" workspaceId="w1" authorId={authorId}>
            <AttachmentsSection taskId="t1" workspaceId="w1" />
            <Ready />
          </AttachmentsProvider>
        </ThemeProvider>,
        lang,
      ),
  };
}

const toggle = (title: string) => screen.findByRole("button", { name: title });

describe("attachments section", () => {
  it("is collapsed by default, with the count in its title", async () => {
    await setup({ "task.update": "all" }, [image, pdf]).render();
    const button = await toggle("Attachments (2)");
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("capture.png")).not.toBeInTheDocument();
  });

  it("lists one row per file, oldest first, with size, origin, author and date", async () => {
    await setup({ "task.update": "all" }, [image, pdf]).render();
    await userEvent.click(await toggle("Attachments (2)"));
    const rows = (await screen.findAllByRole("listitem")) as [HTMLElement, HTMLElement];
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("capture.png");
    expect(rows[0]).toHaveTextContent("340 KB");
    expect(rows[0]).toHaveTextContent(en.attachments.source.description);
    expect(rows[0]).toHaveTextContent("Olivia");
    expect(within(rows[0]).getByRole("time")).toHaveAttribute("datetime", image.createdAt);
    expect(rows[1]).toHaveTextContent("devis.pdf");
    expect(rows[1]).toHaveTextContent(en.attachments.source.comment);
    expect(rows[1]).toHaveTextContent("Marie");
  });

  it("names a super-admin uploader outside the workspace « an administrator », not « a member »", async () => {
    const admin: Dto = { ...image, uploaderId: "root", uploaderIsSuperAdmin: true };
    const other: Dto = { ...pdf, uploaderId: "ghost", uploaderIsSuperAdmin: false };
    await setup({ "task.update": "all" }, [admin, other]).render();
    await userEvent.click(await toggle("Attachments (2)"));
    const rows = (await screen.findAllByRole("listitem")) as [HTMLElement, HTMLElement];
    expect(rows[0]).toHaveTextContent(en.activity.superAdmin);
    expect(rows[1]).toHaveTextContent(en.activity.someone);
  });

  it("writes sizes the French way", async () => {
    await setup({ "task.update": "all" }, [image]).render("fr-FR");
    await userEvent.click(await toggle("Pièces jointes (1)"));
    expect(await screen.findByText(/340\sKo/)).toBeInTheDocument();
    expect(fr.attachments.attach).toBe("Joindre un fichier");
  });

  it("is absent with no file when the user cannot attach", async () => {
    await setup({ "task.read": "all" }, []).render();
    await screen.findByText("ready");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByText(/Attachments/)).not.toBeInTheDocument();
  });

  it("is present, empty, when the user can attach", async () => {
    await setup({ "task.update": "all" }, []).render();
    expect(await toggle("Attachments (0)")).toBeInTheDocument();
  });

  it("opens an image full screen and closes it with Escape", async () => {
    await setup({ "task.update": "all" }, [image, pdf]).render();
    await userEvent.click(await toggle("Attachments (2)"));
    await userEvent.click(await screen.findByRole("button", { name: "capture.png" }));
    const shown = await screen.findByRole("img", { name: "capture.png" });
    expect(shown).toHaveAttribute("src", "/api/attachments/a1");
    const original = screen.getByRole("link", { name: en.attachments.openOriginal });
    expect(original).toHaveAttribute("href", "/api/attachments/a1");
    expect(original).toHaveAttribute("target", "_blank");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("img", { name: "capture.png" })).toBeNull());
  });

  it("opens a non-image file in a new tab", async () => {
    await setup({ "task.update": "all" }, [pdf]).render();
    await userEvent.click(await toggle("Attachments (1)"));
    const link = await screen.findByRole("link", { name: "devis.pdf" });
    expect(link).toHaveAttribute("href", "/api/attachments/a2");
    expect(link).toHaveAttribute("target", "_blank");
  });

  it("offers deletion only on files the server says can be deleted", async () => {
    await setup({ "task.update": "all" }, [image, pdf]).render();
    await userEvent.click(await toggle("Attachments (2)"));
    await screen.findByText("devis.pdf");
    expect(screen.getByRole("button", { name: "Delete capture.png" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete devis.pdf" })).not.toBeInTheDocument();
  });

  it("deletes after a confirmation that names the file", async () => {
    const { calls, render } = setup({ "task.update": "all" }, [image, pdf]);
    await render();
    await userEvent.click(await toggle("Attachments (2)"));
    await userEvent.click(await screen.findByRole("button", { name: "Delete capture.png" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Delete capture.png?");
    expect(calls.deleted).toEqual([]);
    await userEvent.click(
      within(dialog).getByRole("button", { name: en.attachments.deleteConfirm }),
    );
    await waitFor(() => expect(calls.deleted).toEqual(["a1"]));
    await waitFor(() => expect(screen.queryByText("capture.png")).not.toBeInTheDocument());
    expect(screen.getByText("devis.pdf")).toBeInTheDocument();
  });

  it("keeps the file when the confirmation is cancelled", async () => {
    const { calls, render } = setup({ "task.update": "all" }, [image]);
    await render();
    await userEvent.click(await toggle("Attachments (1)"));
    await userEvent.click(await screen.findByRole("button", { name: "Delete capture.png" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(
      within(dialog).getByRole("button", { name: en.attachments.deleteCancel }),
    );
    expect(calls.deleted).toEqual([]);
    expect(screen.getByText("capture.png")).toBeInTheDocument();
  });

  it("attaches a file from the list with source=description", async () => {
    const { calls, render } = setup({ "task.update": "all" }, []);
    await render();
    await userEvent.click(await toggle("Attachments (0)"));
    const input = await screen.findByLabelText(en.attachments.attach, { selector: "input" });
    await userEvent.upload(input, new File(["abc"], "notes.txt", { type: "text/plain" }));
    await waitFor(() => expect(calls.posts).toEqual([{ source: "description", sentFile: true }]));
    expect(await toggle("Attachments (1)")).toBeInTheDocument();
  });

  it("offers no attach button without task.update", async () => {
    await setup({ "task.read": "all" }, [image]).render();
    await userEvent.click(await toggle("Attachments (1)"));
    await screen.findByText("capture.png");
    expect(screen.queryByText(en.attachments.attach)).not.toBeInTheDocument();
  });

  it("judges task.update 'own' on the task's author", async () => {
    const mine = setup({ "task.update": "own" }, [], "u1");
    await mine.render();
    expect(await toggle("Attachments (0)")).toBeInTheDocument();
  });

  it("hides the section for 'own' scope on someone else's task with no file", async () => {
    await setup({ "task.update": "own" }, [], "u2").render();
    await screen.findByText("ready");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("keeps the dialog's title while it closes and disables Cancel while deleting", async () => {
    let release: () => void = () => {};
    const { render } = setup({ "task.update": "all" }, [image]);
    server.use(
      http.delete("/api/attachments/:id", async () => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return new HttpResponse(null, { status: 204 });
      }),
    );
    await render();
    await userEvent.click(await toggle("Attachments (1)"));
    await userEvent.click(await screen.findByRole("button", { name: "Delete capture.png" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(
      within(dialog).getByRole("button", { name: en.attachments.deleteConfirm }),
    );
    expect(
      within(dialog).getByRole("button", { name: en.attachments.deleteCancel }),
    ).toBeDisabled();
    expect(
      within(dialog).getByRole("button", { name: en.attachments.deleteConfirm }),
    ).toBeDisabled();
    release();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("closes the dialog and refreshes the list without alarm when the file is already gone (404)", async () => {
    const { calls, render } = setup({ "task.update": "all" }, [image, pdf], "u1", { delete: 404 });
    await render();
    await userEvent.click(await toggle("Attachments (2)"));
    await userEvent.click(await screen.findByRole("button", { name: "Delete capture.png" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(
      within(dialog).getByRole("button", { name: en.attachments.deleteConfirm }),
    );
    await waitFor(() => expect(screen.queryByText("capture.png")).not.toBeInTheDocument());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(calls.deleted).toEqual(["a1"]);
    expect(screen.queryByText(en.attachments.deleteError)).not.toBeInTheDocument();
  });

  it("toasts, closes the dialog and keeps the file when the deletion fails", async () => {
    const { render } = setup({ "task.update": "all" }, [image], "u1", { delete: 500 });
    await render();
    await userEvent.click(await toggle("Attachments (1)"));
    await userEvent.click(await screen.findByRole("button", { name: "Delete capture.png" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(
      within(dialog).getByRole("button", { name: en.attachments.deleteConfirm }),
    );
    expect(await screen.findByText(en.attachments.deleteError)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "capture.png" })).toBeInTheDocument();
  });

  it.each([
    [413, "The file exceeds 25 MB.", "Le fichier dépasse 25 Mo."],
    [400, "This file type is not accepted.", "Ce type de fichier n'est pas accepté."],
    [500, "The upload failed.", "L'envoi a échoué."],
  ] as const)("toasts the upload error for status %i", async (status, enText, frText) => {
    for (const [lang, text] of [
      ["en-US", enText],
      ["fr-FR", frText],
    ] as const) {
      const { render } = setup({ "task.update": "all" }, [], "u1", { post: status });
      const { unmount } = await render(lang);
      await userEvent.click(await screen.findByRole("button", { name: /\(0\)/ }));
      const input = await screen.findByLabelText(
        lang === "en-US" ? en.attachments.attach : fr.attachments.attach,
        { selector: "input" },
      );
      await userEvent.upload(input, new File(["abc"], "big.bin"));
      expect(await screen.findByText(text)).toBeInTheDocument();
      unmount();
    }
  });
});

/** Reports whether an upload is offered under a given origin. */
function Offer({ source }: { source: "description" | "comment" }) {
  return (
    <AttachmentsSource value={source}>
      <OfferState source={source} />
    </AttachmentsSource>
  );
}
function OfferState({ source }: { source: string }) {
  const { upload, uploadSource } = useAttachments();
  return <p>{`${source}:${uploadSource}:${upload ? "can" : "cannot"}`}</p>;
}

describe("attachments context", () => {
  async function offers(grants: Record<string, string>) {
    setup(grants, []);
    await renderWithProviders(
      <AttachmentsProvider taskId="t1" workspaceId="w1" authorId="u1">
        <Offer source="description" />
        <Offer source="comment" />
        <Ready />
      </AttachmentsProvider>,
    );
    await screen.findByText("ready");
  }

  it("offers description uploads with task.update only", async () => {
    await offers({ "task.update": "all" });
    expect(screen.getByText("description:description:can")).toBeInTheDocument();
    expect(screen.getByText("comment:comment:cannot")).toBeInTheDocument();
  });

  it("offers comment uploads with comment.create only", async () => {
    await offers({ "comment.create": "all" });
    expect(screen.getByText("description:description:cannot")).toBeInTheDocument();
    expect(screen.getByText("comment:comment:can")).toBeInTheDocument();
  });

  it("takes a value supplied directly, for components tested on their own", async () => {
    const upload = async () => image;
    await renderWithProviders(
      <AttachmentsContext.Provider value={{ byId: new Map(), upload, openImage: () => {} }}>
        <OfferState source="direct" />
      </AttachmentsContext.Provider>,
    );
    expect(screen.getByText("direct:undefined:can")).toBeInTheDocument();
  });
});
