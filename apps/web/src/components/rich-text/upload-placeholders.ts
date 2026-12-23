import type { EditorState } from "@tiptap/pm/state";
import { PluginKey } from "@tiptap/pm/state";
import type { DecorationSet } from "@tiptap/pm/view";

/** Holds the placeholders of the files being uploaded; shared so other extensions can look at it. */
export const uploadPlaceholdersKey = new PluginKey<DecorationSet>("attachmentUpload");

/** True while at least one pasted or dropped file is still on its way into this editor. */
export function uploadsPending(state: EditorState): boolean {
  const set = uploadPlaceholdersKey.getState(state);
  return set !== undefined && set.find().length > 0;
}
