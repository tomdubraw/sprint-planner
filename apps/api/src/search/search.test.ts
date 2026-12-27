import { schema } from "@sp/db";
import { eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext, type TestContext } from "../testing/context";
import { addMember, createUser, signIn } from "../testing/factories";
import { holdTx, waitsForLock } from "../testing/tx-hold";

type Created = { id: string; key: string };
type Found = {
  id: string;
  key: string;
  title: string;
  projectId: string;
  projectName: string;
  done: boolean;
};

describe("workspace search", () => {
  let ctx: TestContext;
  let root: string;
  let rootId: string;
  let n = 0;

  beforeAll(async () => {
    ctx = await createTestContext();
    rootId = (await createUser(ctx, { email: "root@example.com", superAdmin: true })).id;
    root = await signIn(ctx.app, "root@example.com");
  });
  afterAll(() => ctx.close());

  const call = (
    cookie: string,
    method: "GET" | "POST" | "PATCH" | "DELETE",
    url: string,
    payload?: object,
  ) => ctx.app.inject({ method, url, headers: { cookie }, payload });

  async function setup() {
    n++;
    const ownerEmail = `owner${n}@example.com`;
    await createUser(ctx, { email: ownerEmail });
    const cookie = await signIn(ctx.app, ownerEmail);
    const ws = (await call(root, "POST", "/api/workspaces", { name: `W${n}`, ownerEmail })).json()
      .id as string;
    const post = async <T = Created>(url: string, payload: object) => {
      const res = await call(cookie, "POST", url, payload);
      expect(res.statusCode).toBe(201);
      return res.json() as T;
    };
    const project = (key: string) => post(`/api/workspaces/${ws}/projects`, { name: key, key });
    const web = await project("WEB");
    const int = await project("INT");
    const add = (title: string, description?: string, projectId = web.id) =>
      post(`/api/projects/${projectId}/tasks`, { title, description });
    const raw = (q: string, as = cookie, extra = "") =>
      call(as, "GET", `/api/workspaces/${ws}/tasks/search?q=${encodeURIComponent(q)}${extra}`);
    const search = async (q: string, as = cookie, extra = "") => {
      const res = await raw(q, as, extra);
      expect(res.statusCode).toBe(200);
      return res.json() as Found[];
    };
    const titles = async (q: string, as = cookie) => (await search(q, as)).map((t) => t.title);
    /** Vieillit une tâche en base : l'ordre ne dépend pas de la vitesse du test. */
    const age = (task: Created, days: number) =>
      ctx.db
        .update(schema.task)
        .set({ updatedAt: sql`now() - make_interval(days => ${days}::int)` })
        .where(eq(schema.task.id, task.id));
    const member = async (projectIds: string[] | null) => {
      const email = `member${n}@example.com`;
      const user = await createUser(ctx, { email });
      const memberId = await addMember(ctx, {
        workspaceId: ws,
        userId: user.id,
        roleKey: "reader",
        projectIds,
      });
      return { memberId, cookie: await signIn(ctx.app, email) };
    };
    return { ws, cookie, web, int, post, add, raw, search, titles, age, member };
  }

  const lexicon = async (words: string[]) =>
    (
      await ctx.db
        .select()
        .from(schema.searchWord)
        .where(inArray(schema.searchWord.word, words))
        .orderBy(schema.searchWord.word)
    ).map((r) => r.word);

  describe("words", () => {
    it("ignores accents and case on both sides, and finds a word inside a word", async () => {
      const s = await setup();
      const task = await s.add("Préfacturation été");
      const expected = [
        {
          id: task.id,
          key: "WEB-1",
          title: "Préfacturation été",
          projectId: s.web.id,
          projectName: "WEB",
          done: false,
        },
      ];
      for (const q of ["fact", "PREFACT", "préfact", "ÉTÉ", "  ete  "]) {
        expect(await s.search(q)).toEqual(expected);
      }
    });

    it("wants every word, in any order, in the title or the description", async () => {
      const s = await setup();
      await s.add("Export mensuel", "Fichier comptable");
      await s.add("Export seul");
      expect(await s.titles("comptable export")).toEqual(["Export mensuel"]);
      expect(await s.titles("fichier")).toEqual(["Export mensuel"]);
      expect(await s.titles("export absent")).toEqual([]);
    });

    it("ignores Markdown link and image targets, not their text", async () => {
      const s = await setup();
      await s.add("Lien", "Voir [la maquette](https://figma.test/abc) et ![logo](/img/zebre.png)");
      expect(await s.titles("maquette")).toEqual(["Lien"]);
      expect(await s.titles("logo")).toEqual(["Lien"]);
      expect(await s.titles("figma")).toEqual([]);
      expect(await s.titles("zebre")).toEqual([]);
    });

    it.each([
      ["one pair", "[maquette](https://exemple.test/a_(b)/motcache) suite"],
      ["several pairs", "[maquette](https://exemple.test/a_(b)_(c)/motcache) suite"],
      ["nested pairs", "[maquette](https://exemple.test/a_(b(c))/motcache) suite"],
      ["an escaped one", "[maquette](https://exemple.test/a\\)/motcache) suite"],
      ["angle brackets", "[maquette](<https://exemple.test/a)/motcache>) suite"],
      ["a title", '[maquette](https://exemple.test/a "b) motcache") suite'],
      ["text in parentheses around", "([maquette](https://exemple.test/motcache)) suite"],
    ])("ignores a target holding parentheses: %s", async (_name, description) => {
      const s = await setup();
      await s.add("Lien", description);
      expect(await s.titles("motcache")).toEqual([]);
      // Similar words go through the lexicon.
      expect(await s.titles("motcaches")).toEqual([]);
      expect(await s.titles("maquette suite")).toEqual(["Lien"]);
    });

    it.each([
      ["a closing bracket alone", "Incident ](factures) suite"],
      ["an escaped label", "Incident \\[client\\](factures) suite"],
      ["an escaped opening bracket", "Incident \\[client](factures) suite"],
    ])("keeps parentheses that follow no link: %s", async (_name, description) => {
      const s = await setup();
      await s.add("Lien", description);
      expect(await s.titles("factures")).toEqual(["Lien"]);
    });

    it.each([
      ["brackets in the label", "[la [vraie] maquette](/motcache) suite"],
      ["a picture as the label", "[![maquette](/motcache)](/motcache) suite"],
    ])("ignores the target after %s", async (_name, description) => {
      const s = await setup();
      await s.add("Lien", description);
      expect(await s.titles("motcache")).toEqual([]);
      expect(await s.titles("maquette suite")).toEqual(["Lien"]);
    });

    it("reads a title and the searched text as plain text", async () => {
      const s = await setup();
      await s.add("[Bug](urgent) paiement");
      await s.add("Bug paiement");
      expect(await s.titles("urgent")).toEqual(["[Bug](urgent) paiement"]);
      expect(await s.titles("urgents")).toEqual(["[Bug](urgent) paiement"]);
      expect(await s.titles("[bug](urgent)")).toEqual(["[Bug](urgent) paiement"]);
    });

    it("keeps the text after a target that is never closed", async () => {
      const s = await setup();
      await s.add("Lien", "[maquette](brouillon (a) suite");
      expect(await s.titles("brouillon suite")).toEqual(["Lien"]);
    });

    it.each([
      ["%", "Remise 100% acquise"],
      ["_", "variable snake_case"],
      ["\\", "chemin C:\\temp"],
    ])("takes %s literally", async (char, title) => {
      const s = await setup();
      await s.add(title);
      await s.add("sans joker");
      expect(await s.titles(char)).toEqual([title]);
    });

    it("refuses an empty text, an overlong one, a NUL and a limit out of bounds", async () => {
      const s = await setup();
      for (const q of ["", "   ", "x".repeat(101), "a\u0000b"]) {
        expect((await s.raw(q)).statusCode).toBe(400);
      }
      expect((await s.raw("a\u0000b")).json().error.message).toContain("Invalid characters");
      for (const limit of ["0", "51", "x"]) {
        expect((await s.raw("a", s.cookie, `&limit=${limit}`)).statusCode).toBe(400);
      }
      expect((await call(s.cookie, "GET", `/api/workspaces/${s.ws}/tasks/search`)).statusCode).toBe(
        400,
      );
    });

    it("accepts 100 characters, and finds nothing for a text without any letter left", async () => {
      const s = await setup();
      await s.add("x".repeat(100));
      expect(await s.titles("x".repeat(100))).toHaveLength(1);
      expect(await s.titles("a ".repeat(50))).toEqual([]);
      expect(await s.titles("\u0301")).toEqual([]);
    });

    it("returns 20 results by default, and as many as asked up to 50", async () => {
      const s = await setup();
      for (let i = 0; i < 22; i++) await s.add(`lot ${i}`);
      expect(await s.search("lot")).toHaveLength(20);
      expect(await s.search("lot", s.cookie, "&limit=2")).toHaveLength(2);
      expect(await s.search("lot", s.cookie, "&limit=50")).toHaveLength(22);
    });
  });

  describe("order and keys", () => {
    it("puts the exact key first, then titles, then descriptions, the latest change first", async () => {
      const s = await setup();
      const key = await s.add("Cible");
      const described = await s.add("Autre", "Suite de WEB-1");
      const oldTitle = await s.add("Après WEB-1");
      const newTitle = await s.add("Avant WEB-1");
      await s.age(key, 9);
      await s.age(described, 1);
      await s.age(oldTitle, 5);
      await s.age(newTitle, 3);
      const expected = ["Cible", "Avant WEB-1", "Après WEB-1", "Autre"];
      expect(await s.titles("WEB-1")).toEqual(expected);
      expect(await s.titles("web-1")).toEqual(expected);
    });

    it("ranks a task whose words are split between title and description below titles", async () => {
      const s = await setup();
      const title = await s.add("Export budget");
      await s.add("Export", "budget");
      await s.age(title, 5);
      expect(await s.titles("budget export")).toEqual(["Export budget", "Export"]);
    });

    it("breaks ties by id", async () => {
      const s = await setup();
      const tasks = [await s.add("Jumelle"), await s.add("Jumelle"), await s.add("Jumelle")];
      await ctx.db
        .update(schema.task)
        .set({ updatedAt: sql`timestamp '2026-01-01'` })
        .where(eq(schema.task.projectId, s.web.id));
      expect((await s.search("jumelle")).map((t) => t.id)).toEqual(tasks.map((t) => t.id).sort());
    });

    it("finds a task number typed alone, in every project, before the texts", async () => {
      const s = await setup();
      await s.add("Première");
      const web2 = await s.add("Deuxième");
      const mention = await s.add("Version 2");
      await s.add("Un", undefined, s.int.id);
      const int2 = await s.add("Deux", undefined, s.int.id);
      await s.age(web2, 2);
      await s.age(int2, 3);
      expect((await s.search("2")).map((t) => t.id)).toEqual([web2.id, int2.id, mention.id]);
      expect(await s.titles("int-2")).toEqual(["Deux"]);
      // Un numéro seul reste exact ; après la clé du projet, son début suffit.
      expect(await s.titles("1")).toEqual(["Un", "Première"]);
      expect(await s.titles("02")).toEqual([]);
      expect(await s.titles("99999999999999999999")).toEqual([]);
    });
  });

  it("finds a key from its first digits, after the exact one and before the texts", async () => {
    const s = await setup();
    const tasks = [];
    for (let i = 1; i <= 12; i++) tasks.push(await s.add(`tâche ${i}`));
    for (const [i, t] of tasks.entries()) await s.age(t, 20 - i);
    await s.add("Suite de web-1", undefined, s.int.id);
    expect(await s.titles("web-1")).toEqual([
      "tâche 1",
      "tâche 12",
      "tâche 11",
      "tâche 10",
      "Suite de web-1",
    ]);
    expect(await s.titles("web-12")).toEqual(["tâche 12"]);
  });

  it("does not read a number followed by a text as a key", async () => {
    const s = await setup();
    await s.add("Première");
    expect(await s.titles("1 rue")).toEqual([]);
  });

  /** Une tâche par numéro, écrites en base, de la plus ancienne à la plus récente. */
  const seed = (projectId: string, numbers: number[], columnId: string) =>
    ctx.db.insert(schema.task).values(
      numbers.map((number, i) => ({
        id: `${projectId}-${number}`,
        projectId,
        number,
        title: "Page",
        columnId,
        authorId: rootId,
        planRank: "a0",
        boardRank: "a0",
        updatedAt: sql`now() + make_interval(secs => ${i}::int)`,
      })),
    );
  const columnOf = async (projectId: string) =>
    (await ctx.db.select().from(schema.column).where(eq(schema.column.projectId, projectId)))[0]
      ?.id as string;

  it("keeps the 50 smallest numbers that begin like the key", async () => {
    const s = await setup();
    const numbers = Array.from({ length: 60 }, (_, i) => 100 + i);
    await seed(s.web.id, numbers, await columnOf(s.web.id));
    const found = await s.search("web-1", s.cookie, "&limit=50");
    expect(found).toHaveLength(50);
    expect(found[0]?.key).toBe("WEB-149");
  });

  it("finds a number alone, however many hidden projects hold it", async () => {
    const s = await setup();
    const limited = await s.member([s.web.id]);
    const hidden = await columnOf(s.int.id);
    const ids = Array.from({ length: 60 }, (_, i) => `${s.int.id}-h${i}`);
    await ctx.db
      .insert(schema.project)
      .values(ids.map((id, i) => ({ id, workspaceId: s.ws, name: id, key: `H${i}` })));
    for (const id of ids) await seed(id, [7], hidden);
    await seed(s.web.id, [7], await columnOf(s.web.id));
    expect((await s.search("7", limited.cookie)).map((t) => t.key)).toEqual(["WEB-7"]);
  });

  describe("similar words", () => {
    it("finds plurals and typos after every exact match, the latest change first", async () => {
      const s = await setup();
      const near = await s.add("Une facture");
      const inText = await s.add("Compta", "la facture du mois");
      const exact = await s.add("Divers", "les factures");
      await s.age(near, 2);
      await s.age(inText, 1);
      await s.age(exact, 9);
      expect(await s.titles("factures")).toEqual(["Divers", "Compta", "Une facture"]);
      await s.add("Page de connexion");
      expect(await s.titles("conexion")).toEqual(["Page de connexion"]);
    });

    it("mixes an exact and a similar word", async () => {
      const s = await setup();
      await s.add("Facture client");
      await s.add("Facture fournisseur");
      expect(await s.titles("factures client")).toEqual(["Facture client"]);
      // Un mot de moins de 4 lettres reste exigé tel quel, à côté d'un mot ressemblant.
      expect(await s.titles("factures cli")).toEqual(["Facture client"]);
      expect(await s.titles("factures xyz")).toEqual([]);
    });

    it.each([
      ["e-mails", "Envoyer un e-mail"],
      ["sous-tâches", "Une sous-tâche"],
      ["l'exports", "Lancer l'export"],
    ])("compares the parts of a compound word: %s", async (q, title) => {
      const s = await setup();
      await s.add(title);
      expect(await s.titles(q)).toEqual([title]);
    });

    it.each(["facture%", "facture_", "facture\\"])("takes %s as it is typed", async (q) => {
      const s = await setup();
      await s.add("Une facture");
      expect(await s.titles(q)).toEqual([]);
    });

    it("completes the exact matches with similar ones, up to the limit", async () => {
      const s = await setup();
      const exact = await s.add("Les factures");
      const old = await s.add("Une facture ancienne");
      await s.add("Une facture");
      await s.age(exact, 9);
      await s.age(old, 5);
      const limited = await s.search("factures", s.cookie, "&limit=2");
      expect(limited.map((t) => t.title)).toEqual(["Les factures", "Une facture"]);
      expect(await s.search("factures", s.cookie, "&limit=1")).toHaveLength(1);
    });

    it("does not stretch to a different word, a short one or a number", async () => {
      const s = await setup();
      await s.add("Cela devient long");
      await s.add("Les apis publiques");
      await s.add("Dossier 1234567");
      expect(await s.titles("devis")).toEqual([]);
      expect(await s.titles("apu")).toEqual([]);
      expect(await s.titles("1234568")).toEqual([]);
    });

    it("keeps the threshold inside the search", async () => {
      const s = await setup();
      await s.add("Une facture");
      expect(await s.titles("factures")).toEqual(["Une facture"]);
      const pool = ctx.db.$client;
      const clients = await Promise.all(
        Array.from({ length: pool.totalCount }, () => pool.connect()),
      );
      try {
        for (const c of clients) {
          await c.query("select similarity('a', 'b')");
          const { rows } = await c.query("show pg_trgm.similarity_threshold");
          expect(rows[0]).toEqual({ "pg_trgm.similarity_threshold": "0.3" });
        }
      } finally {
        for (const c of clients) c.release();
      }
    });
  });

  describe("lexicon", () => {
    it("learns the words of a new task, a subtask and an edit", async () => {
      const s = await setup();
      const task = await s.add("Quokka", "Wombat [lien](https://dingo.test)");
      await s.post(`/api/tasks/${task.id}/subtasks`, { title: "Numbat" });
      expect(await lexicon(["quokka", "wombat", "numbat", "dingo", "lien"])).toEqual([
        "lien",
        "numbat",
        "quokka",
        "wombat",
      ]);
      const patch = (payload: object) => call(s.cookie, "PATCH", `/api/tasks/${task.id}`, payload);
      expect((await patch({ title: "Échidné" })).statusCode).toBe(200);
      expect(await lexicon(["echidne"])).toEqual(["echidne"]);
      const { descriptionVersion } = (
        await call(s.cookie, "GET", `/api/tasks/${task.id}`)
      ).json() as { descriptionVersion: number };
      const edited = await patch({ description: "Bandicoot", descriptionVersion });
      expect(edited.statusCode).toBe(200);
      expect(await s.titles("bandicot")).toEqual(["Échidné"]);
    });

    it("keeps words of 4 to 40 characters", async () => {
      const s = await setup();
      const [w40, w41] = ["k".repeat(40), "j".repeat(41)];
      await s.add(`emu emus ${w40} ${w41}`);
      expect(await lexicon(["emu", "emus", w40, w41])).toEqual(["emus", w40]);
    });

    it("learns nothing from a write that is rolled back", async () => {
      const s = await setup();
      const task = await s.add("Kiwi");
      await expect(
        ctx.db.transaction(async (tx) => {
          await tx.update(schema.task).set({ title: "Casoar" }).where(eq(schema.task.id, task.id));
          await tx.execute(sql`set constraints all immediate`);
          throw new Error("cancelled");
        }),
      ).rejects.toThrow("cancelled");
      expect(await lexicon(["casoar"])).toEqual([]);
    });

    it("lets two writes bring the same new words at once", async () => {
      const s = await setup();
      const hold = await holdTx(ctx.db, (tx) =>
        tx.insert(schema.searchWord).values({ word: "albatros" }),
      );
      // Mots pris dans l'ordre : l'attente sur « albatros » ne tient pas encore « zorille ».
      const res = call(s.cookie, "POST", `/api/projects/${s.web.id}/tasks`, {
        title: "zorille albatros",
      });
      await waitsForLock(ctx.db, res);
      await hold.finish((tx) => tx.insert(schema.searchWord).values({ word: "zorille" }));
      expect((await res).statusCode).toBe(201);
      expect(await s.titles("albatross")).toEqual(["zorille albatros"]);
    });

    it("never lets words of a hidden project change the results", async () => {
      const s = await setup();
      const limited = await s.member([s.web.id]);
      await s.add("Préfacturation");
      await s.add("Relevé", "deux factures");
      const before = await s.search("factures", limited.cookie);
      expect(before.map((t) => t.title)).toEqual(["Relevé"]);
      await s.add("facture", undefined, s.int.id);
      const suffix = (i: number) =>
        String.fromCharCode(97 + Math.floor(i / 26)) + String.fromCharCode(97 + (i % 26));
      const variants = Array.from({ length: 200 }, (_, i) => `factures${suffix(i)}`);
      await s.add("Variantes", variants.join(" "), s.int.id);
      expect(await lexicon(variants)).toHaveLength(200);
      expect(await s.search("factures", limited.cookie)).toEqual(before);
      // Un mot proche visible reste trouvé, malgré les 200 autres.
      await s.add("Une facture");
      expect(await s.titles("factures", limited.cookie)).toEqual(["Relevé", "Une facture"]);
    });
  });

  describe("scope", () => {
    it("follows a limited member's access, project by project", async () => {
      const s = await setup();
      const limited = await s.member([s.web.id]);
      await s.add("Secret web");
      const hidden = await s.add("Secret int", undefined, s.int.id);
      expect(await s.titles("secret", limited.cookie)).toEqual(["Secret web"]);
      expect(await s.titles("secrets", limited.cookie)).toEqual(["Secret web"]);
      expect(await s.titles(hidden.key, limited.cookie)).toEqual([]);
      await ctx.db
        .delete(schema.workspaceMemberProject)
        .where(eq(schema.workspaceMemberProject.memberId, limited.memberId));
      expect(await s.titles("secret", limited.cookie)).toEqual([]);
    });

    it("answers 404 to a non-member, 401 without session, and shows all to a super-admin", async () => {
      const s = await setup();
      const other = await setup();
      await s.add("Affaire");
      await other.add("Affaire voisine");
      expect((await s.raw("affaire", other.cookie)).statusCode).toBe(404);
      expect((await s.raw("affaire", "")).statusCode).toBe(401);
      expect(await s.titles("affaire", root)).toEqual(["Affaire"]);
    });

    it("leaves archived projects out", async () => {
      const s = await setup();
      await s.add("Vieux dossier");
      const res = await call(s.cookie, "POST", `/api/projects/${s.web.id}/archive`);
      expect(res.statusCode).toBe(204);
      expect(await s.titles("dossier")).toEqual([]);
      expect(await s.titles("WEB-1")).toEqual([]);
    });

    it("includes subtasks and closed sprints; done follows the subtasks", async () => {
      const s = await setup();
      const parent = await s.add("Livrer parent");
      const sub = await s.post(`/api/tasks/${parent.id}/subtasks`, { title: "Livrer enfant" });
      const [doneColumn] = await ctx.db
        .select()
        .from(schema.column)
        .where(sql`${schema.column.projectId} = ${s.web.id} and ${schema.column.isDone}`);
      const finish = (id: string) =>
        ctx.db.update(schema.task).set({ columnId: doneColumn?.id }).where(eq(schema.task.id, id));
      await ctx.db.insert(schema.sprint).values({
        id: `closed${n}`,
        projectId: s.web.id,
        number: 1,
        name: "S1",
        status: "closed",
      });
      await ctx.db
        .update(schema.task)
        .set({ sprintId: `closed${n}` })
        .where(eq(schema.task.projectId, s.web.id));
      const done = async () =>
        Object.fromEntries((await s.search("livrer")).map((t) => [t.title, t.done]));
      await finish(parent.id);
      expect(await done()).toEqual({ "Livrer parent": false, "Livrer enfant": false });
      await finish(sub.id);
      expect(await done()).toEqual({ "Livrer parent": true, "Livrer enfant": true });
    });
  });
});
