import { type Db, schema } from "@sp/db";
import { and, eq } from "drizzle-orm";
import type { FastifyBaseLogger, FastifyRequest } from "fastify";
import type WebSocket from "ws";
import type { Auth } from "../auth/auth";
import { canSeeProject, loadMembership, type Membership } from "../http/access";
import { getActiveSession } from "../http/auth-hooks";

export const CLOSE_SESSION = 4401;
export const CLOSE_ACCESS = 4404;
const CLOSE_INTERNAL = 1011;

export type LiveMessage =
  { type: "project" } | { type: "task"; taskId: string } | { type: "workspace" };

/** Quelles connexions revérifier : celles d'un espace, d'un projet, ou toutes. */
export type RecheckScope = { workspaceId: string } | { projectId: string } | "all";

type Connection = {
  ws: WebSocket;
  request: FastifyRequest;
  userId: string;
  workspaceId: string;
  projectId: string;
  /** Appartenance lue à la dernière vérification : sert à filtrer les signaux des projets reliés. */
  membership: Membership;
  /** Faux entre un sondage et sa réponse. */
  alive: boolean;
};

/** Connexions ouvertes d'un processus : diffusion de signaux sans contenu, coupure à la perte d'accès. */
export class LiveHub {
  readonly #connections = new Set<Connection>();
  readonly #pending = new Set<Promise<unknown>>();
  /** File des émissions : la revérification et l'envoi d'une écriture passent ensemble, jamais entrelacés avec ceux d'une autre. */
  #queue: Promise<unknown> = Promise.resolve();
  readonly #timer: NodeJS.Timeout;
  #ticking = false;

  constructor(
    private readonly db: Db,
    private readonly auth: Auth,
    private readonly log: FastifyBaseLogger,
    heartbeatMs: number,
  ) {
    this.#timer = setInterval(() => this.#track(this.#heartbeat()), heartbeatMs);
    this.#timer.unref();
  }

  get size() {
    return this.#connections.size;
  }

  /** Suit une tâche de fond : `settled` l'attend. Ne rejette jamais. */
  #track(work: Promise<unknown>, log: Pick<FastifyBaseLogger, "error"> = this.log) {
    const tracked = work.catch((error) => log.error(error, "live task failed"));
    this.#pending.add(tracked);
    tracked.finally(() => this.#pending.delete(tracked));
    return tracked;
  }

  /** Met `work` en file ; un échec est journalisé dans `log` et ne casse pas la file. */
  enqueue(work: () => unknown, log?: Pick<FastifyBaseLogger, "error">) {
    const unit = this.#queue.then(work);
    this.#queue = unit.catch(() => {});
    this.#track(unit, log);
  }

  /** Signal `workspace` d'une écriture sans projet (acceptation d'invitation). */
  signalWorkspace(workspaceId: string) {
    this.enqueue(() => this.publishWorkspace(workspaceId));
  }

  /** Se règle quand plus aucune émission ni vérification n'est en cours. */
  async settled() {
    while (this.#pending.size > 0) await Promise.allSettled([...this.#pending]);
  }

  /**
   * Enregistre la connexion ouverte pour la requête (déjà contrôlée par `requireProject`), puis
   * revérifie son accès une fois : un retrait validé entre ce contrôle et ici ne laisse rien ouvert.
   */
  admit(ws: WebSocket, request: FastifyRequest) {
    if (ws.readyState !== ws.OPEN) return;
    const connection: Connection = {
      ws,
      request,
      userId: request.user.id,
      workspaceId: request.project.workspaceId,
      projectId: request.project.id,
      membership: request.membership,
      alive: true,
    };
    this.#connections.add(connection);
    ws.on("close", () => this.#connections.delete(connection));
    ws.on("pong", () => {
      connection.alive = true;
    });
    this.enqueue(() => this.#verify(connection));
  }

  /** Raison de couper la connexion, ou `null` : compte désactivé, accès retiré, projet supprimé. */
  async #lostAccess(c: Connection): Promise<number | null> {
    const [user] = await this.db
      .select({ disabledAt: schema.user.disabledAt })
      .from(schema.user)
      .where(eq(schema.user.id, c.userId));
    if (!user || user.disabledAt) return CLOSE_SESSION;
    const membership = await loadMembership(this.db, c.userId, c.workspaceId);
    if (!membership || !canSeeProject(membership, c.projectId)) return CLOSE_ACCESS;
    const [project] = await this.db
      .select({ id: schema.project.id })
      .from(schema.project)
      .where(
        and(eq(schema.project.id, c.projectId), eq(schema.project.workspaceId, c.workspaceId)),
      );
    if (!project) return CLOSE_ACCESS;
    c.membership = membership;
    return null;
  }

  #close(c: Connection, code: number) {
    this.#connections.delete(c);
    c.ws.close(code);
  }

  async #verify(c: Connection) {
    try {
      const code = await this.#lostAccess(c);
      if (code !== null) this.#close(c, code);
    } catch (error) {
      // Sans réponse sûre, mieux vaut couper : le client se reconnecte et repasse les contrôles.
      this.log.error(error, "live access check failed");
      this.#close(c, CLOSE_INTERNAL);
    }
  }

  /** Revérifie les connexions visées ; rend la main quand toutes ont été tranchées. */
  async recheck(scope: RecheckScope) {
    const targets = [...this.#connections].filter(
      (c) =>
        scope === "all" ||
        ("workspaceId" in scope
          ? c.workspaceId === scope.workspaceId
          : c.projectId === scope.projectId),
    );
    // Un par un : le pool de connexions est partagé avec les requêtes ordinaires.
    for (const c of targets) await this.#verify(c);
  }

  #send(c: Connection, message: LiveMessage) {
    if (c.ws.readyState === c.ws.OPEN) c.ws.send(JSON.stringify(message));
  }

  /**
   * Signal `project` : aux connexions des projets touchés (`touched` : id → espace), et à celles
   * des projets reliés (`linked` : id → projets touchés qui les relient) qui voient aussi l'un d'eux.
   */
  publishProject(touched: Map<string, string>, linked: Map<string, Set<string>>) {
    const message: LiveMessage = { type: "project" };
    for (const c of this.#connections) {
      const via = linked.get(c.projectId);
      const direct = touched.has(c.projectId);
      const sees = (id: string) =>
        touched.get(id) === c.workspaceId && canSeeProject(c.membership, id);
      if (direct || (via && [...via].some(sees))) this.#send(c, message);
    }
  }

  publishTask(projectId: string, taskId: string) {
    for (const c of this.#connections) {
      if (c.projectId === projectId) this.#send(c, { type: "task", taskId });
    }
  }

  /**
   * Signal `workspace` aux connexions de l'espace dont l'appartenance (mémorisée) voit `projectId` :
   * renommage, archivage ou suppression du projet, qui changent la liste des projets.
   */
  publishWorkspaceSeeing(workspaceId: string, projectId: string) {
    for (const c of this.#connections) {
      if (c.workspaceId === workspaceId && canSeeProject(c.membership, projectId)) {
        this.#send(c, { type: "workspace" });
      }
    }
  }

  /** Signal `workspace` : à toutes les connexions de l'espace, ou de tous les espaces sans `workspaceId`. */
  publishWorkspace(workspaceId?: string) {
    for (const c of this.#connections) {
      if (workspaceId === undefined || c.workspaceId === workspaceId) {
        this.#send(c, { type: "workspace" });
      }
    }
  }

  async #heartbeat() {
    if (this.#ticking) return;
    this.#ticking = true;
    try {
      // Coupures et sondages d'abord, sans attendre les lectures de session.
      const alive: Connection[] = [];
      for (const c of this.#connections) {
        if (!c.alive) c.ws.terminate();
        else {
          c.alive = false;
          c.ws.ping();
          alive.push(c);
        }
      }
      for (const c of alive) {
        try {
          // Sans prolonger la session : une page ouverte ne l'empêche pas d'expirer.
          const session = await getActiveSession(this.auth, c.request, { disableRefresh: true });
          if (!session) this.#close(c, CLOSE_SESSION);
        } catch (error) {
          this.log.error(error, "live session check failed");
        }
      }
    } finally {
      this.#ticking = false;
    }
  }

  close() {
    clearInterval(this.#timer);
    for (const c of this.#connections) c.ws.terminate();
    this.#connections.clear();
  }
}
