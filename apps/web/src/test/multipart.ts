export type Part = { name: string; filename?: string; value: string };

/**
 * The parts of a multipart request, in order. `request.formData()` cannot be used under jsdom:
 * it replaces the global `File`, which undici's parser then rejects.
 */
export async function multipartParts(request: Request): Promise<Part[]> {
  const text = await request.text();
  return [
    ...text.matchAll(
      /Content-Disposition: form-data; name="([^"]*)"(?:; filename="([^"]*)")?\r\n(?:Content-Type:[^\r]*\r\n)?\r\n([\s\S]*?)\r\n--/gi,
    ),
  ].map((m) => ({ name: m[1] ?? "", filename: m[2], value: m[3] ?? "" }));
}
