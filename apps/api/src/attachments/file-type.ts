type AttachmentKind = "image" | "pdf" | "file";
type SniffedType = { kind: AttachmentKind; mimeType: string };

const REJECTED_EXTENSIONS: Record<string, true> = {
  exe: true,
  msi: true,
  bat: true,
  cmd: true,
  com: true,
  scr: true,
  ps1: true,
  sh: true,
  app: true,
  dmg: true,
  jar: true,
  js: true,
  vbs: true,
  dll: true,
};

const startsWith = (head: Uint8Array, signature: number[], offset = 0) =>
  signature.every((b, i) => head[offset + i] === b);

const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

/** Signatures d'exécutables et de scripts : PE (`MZ`), ELF, Mach-O (tous ordres), `#!`. */
const EXECUTABLE_SIGNATURES = [
  ascii("MZ"),
  [0x7f, 0x45, 0x4c, 0x46],
  [0xfe, 0xed, 0xfa, 0xce],
  [0xfe, 0xed, 0xfa, 0xcf],
  [0xce, 0xfa, 0xed, 0xfe],
  [0xcf, 0xfa, 0xed, 0xfe],
  [0xca, 0xfe, 0xba, 0xbe],
  ascii("#!"),
];

/**
 * Type réel d'après la signature (`head` : au plus les 16 premiers octets), jamais d'après le
 * `Content-Type` du client. L'extension ne sert qu'à refuser les exécutables.
 */
export function sniffType(head: Uint8Array, filename: string): SniffedType | "rejected" {
  const dot = filename.lastIndexOf(".");
  const extension = dot === -1 ? "" : filename.slice(dot + 1).toLowerCase();
  if (Object.hasOwn(REJECTED_EXTENSIONS, extension)) return "rejected";
  if (EXECUTABLE_SIGNATURES.some((s) => startsWith(head, s))) return "rejected";

  if (startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { kind: "image", mimeType: "image/png" };
  }
  if (startsWith(head, [0xff, 0xd8, 0xff])) return { kind: "image", mimeType: "image/jpeg" };
  if (startsWith(head, ascii("GIF87a")) || startsWith(head, ascii("GIF89a"))) {
    return { kind: "image", mimeType: "image/gif" };
  }
  if (startsWith(head, ascii("RIFF")) && startsWith(head, ascii("WEBP"), 8)) {
    return { kind: "image", mimeType: "image/webp" };
  }
  if (startsWith(head, ascii("%PDF-"))) return { kind: "pdf", mimeType: "application/pdf" };
  return { kind: "file", mimeType: "application/octet-stream" };
}

const MAX_FILENAME = 255;

/** Base du chemin, sans caractères de contrôle, 255 caractères au plus ; vide → « fichier ». */
export function sanitizeFilename(raw: string): string {
  const base = raw.slice(Math.max(raw.lastIndexOf("/"), raw.lastIndexOf("\\")) + 1);
  const cleaned = base
    // biome-ignore lint/suspicious/noControlCharactersInRegex: retirer les caractères de contrôle est le but.
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, "")
    .trimStart();
  // Les points et blancs finals sont ignorés par Windows : `a.exe.` reste un `.exe`. Retirés
  // après la coupe, sinon elle peut en laisser un. Le nom ne finit donc jamais par `.`.
  const name = [...cleaned]
    .slice(0, MAX_FILENAME)
    .join("")
    .replace(/[\s.]+$/, "");
  return name === "" ? "fichier" : name;
}

function encodeRfc5987(value: string): string {
  return encodeURIComponent(value).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/** `inline` pour les images et le PDF, `attachment` sinon ; le nom ASCII sert de repli. */
export function contentDisposition(kind: AttachmentKind, filename: string): string {
  const fallback = filename.replace(/[^\x20-\x7e]|["\\]/g, "_");
  const disposition = kind === "file" ? "attachment" : "inline";
  return `${disposition}; filename="${fallback}"; filename*=UTF-8''${encodeRfc5987(filename)}`;
}
