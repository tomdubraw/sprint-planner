import type { Db } from "@sp/db";
import { sql } from "drizzle-orm";
import { onTestFinished } from "vitest";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * Ouvre une transaction, y exécute `acquire` (par ex. un `select … for update`), puis la garde
 * ouverte jusqu'à `finish` : permet de produire une course déterministe avec un appel concurrent.
 * `finish(work)` exécute `work` dans la transaction avant de la valider. Si le test échoue avant
 * `finish`, la transaction est libérée à la fin du test : sinon le pool ne se fermerait jamais.
 */
export async function holdTx(db: Db, acquire: (tx: Tx) => Promise<unknown>) {
  let resolveGate!: (work?: (tx: Tx) => Promise<unknown>) => void;
  const gate = new Promise<((tx: Tx) => Promise<unknown>) | undefined>((r) => {
    resolveGate = r;
  });
  let ready!: () => void;
  const acquired = new Promise<void>((r) => {
    ready = r;
  });
  const done = db.transaction(async (tx) => {
    await tx.execute(sql`select 1`);
    await acquire(tx);
    ready();
    const work = await gate;
    if (work) await work(tx);
  });
  // Évite un rejet non géré si l'acquisition échoue avant que le test n'attende `done`.
  done.catch(() => {});
  onTestFinished(async () => {
    resolveGate();
    await done.catch(() => {});
  });
  await Promise.race([acquired, done]);
  return {
    finish: async (work?: (tx: Tx) => Promise<unknown>) => {
      resolveGate(work);
      await done;
    },
  };
}

/**
 * Se règle dès que `count` sessions de la base de test attendent un verrou. Échoue dès que `waiter` se
 * règle d'abord (il n'a pas attendu) ou que le test se termine (délai dépassé) : pas d'attente sans fin.
 */
export async function waitsForLock(db: Db, waiter: Promise<unknown>, count = 1) {
  let settled = false;
  let ended = false;
  waiter.then(
    () => {
      settled = true;
    },
    () => {
      settled = true;
    },
  );
  onTestFinished(() => {
    ended = true;
  });
  for (;;) {
    const { rows } = await db.execute<{ n: number }>(
      sql`select count(distinct l.pid)::int as n from pg_locks l join pg_stat_activity a on a.pid = l.pid
          where not l.granted and a.datname = current_database()`,
    );
    if ((rows[0]?.n ?? 0) >= count) return;
    if (settled) throw new Error("finished without waiting for the lock");
    if (ended) throw new Error("test ended while waiting for the lock");
    await new Promise((r) => setImmediate(r));
  }
}

/** `true` si `p` n'est pas réglée après `ms` millisecondes. */
export async function stillPending(p: Promise<unknown>, ms = 400): Promise<boolean> {
  const settled = p.then(
    () => "settled",
    () => "settled",
  );
  return (
    (await Promise.race([settled, new Promise((r) => setTimeout(() => r("pending"), ms))])) ===
    "pending"
  );
}
