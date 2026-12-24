import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

/** A description being typed: `baseVersion` is the version of the text it started from. */
type Draft = { text: string; baseVersion: number };

// Unsaved texts of panels that were closed, by account and task, kept until the page is reloaded.
const kept = new Map<string, Draft>();

/** Forgets every stored text (test isolation: the map outlives a rendered panel). */
export const forgetKeptDescriptions = () => kept.clear();

type State = {
  /** Null while the field is untouched: it then follows the task. */
  draft: Draft | null;
  /** The task's text (and version) the editor was last aligned on; an edit that comes back to it is no edit. */
  origin: string;
  originVersion: number;
  /** Changes to remount the editor on another text. */
  key: number;
  /** The remount follows a user action: the editor takes the focus. */
  focus: boolean;
  /** The text of the save in flight. */
  saving: string | null;
  /** The draft was restored from a closed panel and is not saved yet. */
  restored: boolean;
};

// The draft is older than the task, and says something else than it. While a save is in flight, what
// comes back with its own text (or while nothing was typed beyond it) is our own save, not someone else's.
const inConflict = (draft: Draft | null, saving: string | null, text: string, version: number) =>
  draft !== null &&
  version > draft.baseVersion &&
  draft.text !== text &&
  (saving === null || (draft.text !== saving && text !== saving));

/**
 * The description being edited, against the one the server holds. The editor reads its value only when it
 * mounts: `value` is what to mount it with, `editorKey` changes when it must show another text.
 */
export function useDescriptionDraft({
  userId,
  taskId,
  text,
  version,
  save,
}: {
  /** The signed-in account: remount when it changes, an unsaved text belongs to its author. */
  userId: string;
  taskId: string;
  text: string;
  version: number;
  /** Writes the description given the version it was based on; resolves with the version now held. */
  save: (text: string, baseVersion: number) => Promise<number>;
}) {
  const { t } = useTranslation();
  const keptKey = `${userId}:${taskId}`;
  const [state, setState] = useState<State>(() => ({
    draft: kept.get(keptKey) ?? null,
    restored: kept.has(keptKey),
    origin: text,
    originVersion: version,
    key: 0,
    focus: false,
    saving: null,
  }));
  const [uploading, setUploading] = useState(false);

  // Settled while rendering, so the editor never shows a stale text for a frame.
  let s = state;
  if (s.saving === null && s.draft?.text === text && version >= s.originVersion)
    s = { ...s, draft: null, restored: false, origin: text, originVersion: version };
  // A file still uploading lives in the mounted editor: a remount would lose it.
  else if (!s.draft && version > s.originVersion && !uploading)
    s = { ...s, origin: text, originVersion: version, key: s.key + 1, focus: false };
  if (s !== state) setState(s);

  const ref = useRef(s);
  ref.current = s;
  const latest = useRef({ text, version, t });
  latest.current = { text, version, t };
  const queued = useRef(false);
  const mounted = useRef(true);
  const update = (patch: Partial<State>) => {
    ref.current = { ...ref.current, ...patch };
    setState(ref.current);
  };
  // The newest text the server is known to hold: the task's, or what our own save just wrote.
  const known = () => {
    const { text, version } = latest.current;
    const { origin, originVersion } = ref.current;
    return version > originVersion ? { text, version } : { text: origin, version: originVersion };
  };

  const conflict = inConflict(s.draft, s.saving, text, version);

  // Closed with a conflict: the typed text waits for the next opening.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `keep` only reads refs
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const { draft, saving } = ref.current;
      const { text, version } = latest.current;
      // A save in flight decides by its outcome; otherwise whatever is not saved is kept.
      if (
        draft &&
        (inConflict(draft, saving, text, version) ||
          (saving === null && draft.text !== known().text))
      )
        keep(draft);
      else kept.delete(keptKey);
    };
  }, [keptKey]);

  function keep(draft: Draft) {
    kept.set(keptKey, draft);
    toast.warning(latest.current.t("task.conflictKept"));
  }

  function send(body: string, baseVersion: number) {
    update({ saving: body });
    save(body, baseVersion).then(
      (written) => {
        const { draft } = ref.current;
        // What was sent is now the known text. Typing that went on starts from the version just written.
        // Cancelled meanwhile, the editor shows the older text: it follows the task once read again.
        update({
          saving: null,
          ...(draft && {
            origin: body,
            originVersion: written,
            draft: draft.text !== body ? { text: draft.text, baseVersion: written } : null,
            restored: draft.text !== body && ref.current.restored,
          }),
        });
        if (queued.current) {
          queued.current = false;
          commit();
        }
      },
      () => {
        // A failed save is tried again by the next blur; after a close, the text waits for the next opening.
        queued.current = false;
        update({ saving: null });
        const { draft } = ref.current;
        if (!mounted.current && draft) keep(draft);
      },
    );
  }

  function commit() {
    const { draft, saving } = ref.current;
    const { text, version } = latest.current;
    if (!draft || inConflict(draft, saving, text, version)) return;
    if (saving !== null) {
      if (draft.text !== saving) queued.current = true;
    } else if (draft.text !== known().text) send(draft.text, draft.baseVersion);
  }

  function onChange(md: string) {
    const { draft, originVersion, saving } = ref.current;
    const k = known();
    // Back to the known text: untouched, the field follows the task again.
    if (saving === null && md === k.text)
      update({ draft: null, restored: false, origin: k.text, originVersion: k.version });
    else update({ draft: { text: md, baseVersion: draft?.baseVersion ?? originVersion } });
  }

  /** Shows the task's text again, in a new editor that takes the focus. */
  function reset() {
    if (uploading) return;
    const { text, version } = latest.current;
    update({
      draft: null,
      restored: false,
      origin: text,
      originVersion: version,
      key: ref.current.key + 1,
      focus: true,
    });
  }

  function keepMine() {
    const { draft, saving } = ref.current;
    if (!draft || uploading || saving !== null) return;
    const { version } = known();
    update({
      draft: { ...draft, baseVersion: version },
      restored: false,
      key: ref.current.key + 1,
      focus: true,
    });
    send(draft.text, version);
  }

  return {
    /** The text to mount the editor with. */
    value: s.draft?.text ?? s.origin,
    editorKey: s.key,
    autoFocus: s.focus,
    conflict,
    /** A text restored from a closed panel, not saved yet, with no newer version to meet. */
    unsaved: !conflict && s.restored && s.draft !== null,
    saving: s.saving !== null,
    /** The task's text. */
    recent: text,
    uploading,
    setUploading,
    onChange,
    commit,
    /** A file just landed in the text: with a conflict, it is only kept. */
    attachmentInserted: (md: string) => {
      onChange(md);
      commit();
    },
    keepMine,
    takeRecent: reset,
    cancel: reset,
  };
}
