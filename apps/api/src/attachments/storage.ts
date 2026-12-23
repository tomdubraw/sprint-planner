import type { Readable } from "node:stream";
import type { Config } from "../config";
import { DiskStorage } from "./disk-storage";
import { S3Storage } from "./s3-storage";

export interface Storage {
  /** Écrit tout le flux sous `key`. Rejette si le flux échoue (taille dépassée…) ; dans ce cas rien ne reste sous `key`. */
  put(key: string, body: Readable): Promise<void>;
  /** Flux du fichier ; rejette `StorageNotFoundError` si la clé n'existe pas. */
  get(key: string): Promise<Readable>;
  /** Idempotent : une clé absente n'est pas une erreur. */
  delete(key: string): Promise<void>;
}

export class StorageNotFoundError extends Error {
  constructor(readonly key: string) {
    super(`Storage key not found: ${key}`);
    this.name = "StorageNotFoundError";
  }
}

export function createStorage(config: Config): Storage {
  if (config.STORAGE_DRIVER === "s3") {
    return new S3Storage({
      endpoint: config.S3_ENDPOINT as string,
      region: config.S3_REGION as string,
      bucket: config.S3_BUCKET as string,
      accessKeyId: config.S3_ACCESS_KEY_ID as string,
      secretAccessKey: config.S3_SECRET_ACCESS_KEY as string,
      forcePathStyle: config.S3_FORCE_PATH_STYLE,
    });
  }
  return new DiskStorage(config.STORAGE_DIR);
}
