import { describe, expect, it } from "vitest";
import { contentDisposition, sanitizeFilename, sniffType } from "./file-type";

const bytes = (...b: number[]) => Uint8Array.from(b);
const text = (s: string) => new TextEncoder().encode(s);

describe("sniffType", () => {
  it.each([
    ["PNG", bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0), "image/png"],
    ["JPEG", bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0x10), "image/jpeg"],
    ["GIF87a", text("GIF87a\x01\x00"), "image/gif"],
    ["GIF89a", text("GIF89a\x01\x00"), "image/gif"],
    ["WebP", text("RIFF\x24\x00\x00\x00WEBPVP8 "), "image/webp"],
  ])("recognises %s by signature, whatever the name", (_n, head, mimeType) => {
    expect(sniffType(head, "capture.png")).toEqual({ kind: "image", mimeType });
    expect(sniffType(head, "no-extension")).toEqual({ kind: "image", mimeType });
  });

  it("recognises a PDF", () => {
    expect(sniffType(text("%PDF-1.7\n"), "devis.pdf")).toEqual({
      kind: "pdf",
      mimeType: "application/pdf",
    });
  });

  it("does not take a RIFF container that is not WebP for an image", () => {
    expect(sniffType(text("RIFF\x24\x00\x00\x00WAVEfmt "), "a.png")).toEqual({
      kind: "file",
      mimeType: "application/octet-stream",
    });
  });

  it.each([
    ["PE", text("MZ\x90\x00\x03")],
    ["ELF", bytes(0x7f, 0x45, 0x4c, 0x46, 2, 1)],
    ["Mach-O 64", bytes(0xcf, 0xfa, 0xed, 0xfe, 7, 0)],
    ["script shebang", text("#!/bin/sh\n")],
  ])("rejects an executable (%s) even when named like an image", (_n, head) => {
    expect(sniffType(head, "capture.png")).toBe("rejected");
  });

  it.each([
    "outil.exe",
    "Setup.MSI",
    "a.bat",
    "a.cmd",
    "a.com",
    "a.scr",
    "a.ps1",
    "a.sh",
    "a.app",
    "a.dmg",
    "a.jar",
    "a.js",
    "a.vbs",
    "a.dll",
  ])("rejects %s by extension even with an image signature", (name) => {
    expect(sniffType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), name)).toBe("rejected");
  });

  it("does not take a RIFF-less buffer with WEBP at offset 8 for an image", () => {
    expect(sniffType(text("abcd\x00\x00\x00\x00WEBPVP8 "), "a.webp")).toEqual({
      kind: "file",
      mimeType: "application/octet-stream",
    });
  });

  it("checks the extension after the last dot only, and not at all without a dot", () => {
    const png = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    for (const name of ["exe", "sh", "js", "EXE", "tar.gz", "exe.txt"]) {
      expect(sniffType(png, name)).toEqual({ kind: "image", mimeType: "image/png" });
    }
    expect(sniffType(png, "setup.tar.EXE")).toBe("rejected");
    expect(sniffType(png, ".sh")).toBe("rejected");
  });

  it("serves HTML and SVG as generic files, never as images", () => {
    const generic = { kind: "file", mimeType: "application/octet-stream" };
    expect(sniffType(text("<html><body>"), "capture.png")).toEqual(generic);
    expect(sniffType(text("<svg xmlns="), "logo.svg")).toEqual(generic);
    expect(sniffType(new Uint8Array(), "vide.txt")).toEqual(generic);
  });
});

describe("sanitizeFilename", () => {
  it("keeps the base name only", () => {
    expect(sanitizeFilename("../../etc/passwd")).toBe("passwd");
    expect(sanitizeFilename("C:\\Users\\a\\devis.pdf")).toBe("devis.pdf");
  });

  it("strips control characters", () => {
    expect(sanitizeFilename("a\r\nb\x00c.png")).toBe("abc.png");
  });

  it("strips trailing dots and spaces so the real extension is checked", () => {
    expect(sanitizeFilename("a.exe.")).toBe("a.exe");
    expect(sanitizeFilename("a.exe ")).toBe("a.exe");
    expect(sanitizeFilename("a.exe. . ")).toBe("a.exe");
    expect(sanitizeFilename("...")).toBe("fichier");
    expect(sniffType(new Uint8Array(), sanitizeFilename("setup.exe."))).toBe("rejected");
  });

  it("trims surrounding whitespace, including non-breaking spaces before the dots", () => {
    expect(sanitizeFilename("   a.png")).toBe("a.png");
    expect(sanitizeFilename("\u00a0a.png")).toBe("a.png");
    expect(sanitizeFilename("a.exe.\u00a0")).toBe("a.exe");
    expect(sanitizeFilename("   ")).toBe("fichier");
  });

  it.each([
    ["a dot", `${"a".repeat(250)}.exe.b`],
    ["a space", `${"a".repeat(250)}.exe b`],
    ["a non-breaking space", `${"a".repeat(250)}.exe\u00a0b`],
  ])("never leaves %s at the end after capping, so a hidden .exe is still refused", (_n, raw) => {
    const name = sanitizeFilename(raw);
    expect(name).toBe(`${"a".repeat(250)}.exe`);
    expect(sniffType(new Uint8Array(), name)).toBe("rejected");
  });

  it("caps at 255 characters and falls back when empty", () => {
    expect(sanitizeFilename("x".repeat(300))).toHaveLength(255);
    expect(sanitizeFilename("")).toBe("fichier");
    expect(sanitizeFilename("dir/")).toBe("fichier");
    expect(sanitizeFilename("\r\n")).toBe("fichier");
  });
});

describe("contentDisposition", () => {
  it("encodes accents in filename*", () => {
    expect(contentDisposition("image", "capture été.png")).toBe(
      `inline; filename="capture _t_.png"; filename*=UTF-8''capture%20%C3%A9t%C3%A9.png`,
    );
  });

  it("percent-encodes the characters encodeURIComponent leaves, in upper case", () => {
    expect(contentDisposition("file", "a'b(c)d*e.txt")).toBe(
      `attachment; filename="a'b(c)d*e.txt"; filename*=UTF-8''a%27b%28c%29d%2Ae.txt`,
    );
  });

  it("is attachment for generic files and inline for pdf", () => {
    expect(contentDisposition("file", "a.txt")).toMatch(/^attachment; /);
    expect(contentDisposition("pdf", "a.pdf")).toMatch(/^inline; /);
  });

  it("cannot be used to inject a header or break out of the quoted name", () => {
    const header = contentDisposition("file", sanitizeFilename('a"b\r\nX-Injected: 1.png'));
    expect(header).not.toMatch(/[\r\n]/);
    const quoted = header.match(/filename="([^"]*)"/);
    expect(quoted?.[1]).toBe("a_bX-Injected: 1.png");
    expect(header).toContain("filename*=UTF-8''a%22bX-Injected%3A%201.png");
    expect(contentDisposition("file", 'a\\b"c.png')).toContain('filename="a_b_c.png"');
  });
});
