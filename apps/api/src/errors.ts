export type ErrorCode =
  | "VALIDATION"
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "GONE"
  | "PAYLOAD_TOO_LARGE"
  | "UNSUPPORTED_MEDIA_TYPE"
  | "MAIL_FAILED"
  | "INTERNAL";

export type ErrorStatus = 400 | 401 | 403 | 404 | 409 | 410 | 413 | 502;

export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly status: ErrorStatus,
    message: string,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export const badRequest = (msg: string) => new AppError("VALIDATION", 400, msg);
export const forbidden = (msg: string) => new AppError("FORBIDDEN", 403, msg);
export const notFound = (msg: string) => new AppError("NOT_FOUND", 404, msg);
export const conflict = (msg: string) => new AppError("CONFLICT", 409, msg);
export const mailFailed = (msg: string) => new AppError("MAIL_FAILED", 502, msg);
export const gone = (msg: string) => new AppError("GONE", 410, msg);
export const payloadTooLarge = (msg: string) => new AppError("PAYLOAD_TOO_LARGE", 413, msg);
