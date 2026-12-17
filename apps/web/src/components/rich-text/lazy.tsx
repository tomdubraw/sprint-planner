import { lazy } from "react";

// TipTap is heavy: it loads once, with the first rich text shown (task panel, comments), not with the app.
// Every consumer imports these two components, so the chunk is requested a single time.
export const LazyRichTextEditor = lazy(() =>
  import("./rich-text-editor").then((m) => ({ default: m.RichTextEditor })),
);
export const LazyRichText = lazy(() =>
  import("./rich-text").then((m) => ({ default: m.RichText })),
);
