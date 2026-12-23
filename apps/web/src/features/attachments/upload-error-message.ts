import { ApiError } from "@/api/client";

/** The sentence a refused upload is reported with. */
export function uploadErrorMessage(error: unknown, t: (key: string) => string): string {
  if (error instanceof ApiError && error.status === 413) return t("attachments.tooLarge");
  if (error instanceof ApiError && error.status === 400) return t("attachments.typeRefused");
  return t("attachments.uploadError");
}
