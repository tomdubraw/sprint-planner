import { z } from "zod";

const configSchema = z
  .object({
    DATABASE_URL: z.string().min(1),
    APP_URL: z.url(),
    API_URL: z.url(),
    SMTP_URL: z.string().min(1),
    AUTH_SECRET: z.string().min(32),
    STORAGE_DRIVER: z.enum(["disk", "s3"]).default("disk"),
    STORAGE_DIR: z.string().min(1).default("./data/attachments"),
    ATTACHMENT_MAX_BYTES: z.coerce.number().int().positive().default(26214400),
    // Durée maximale pour recevoir une requête entière : un envoi qui cesse d'émettre est coupé.
    REQUEST_TIMEOUT_MS: z.coerce.number().int().positive().default(600_000),
    /** Âge de la plus ancienne notification en attente quand le récapitulatif part, en minutes. */
    NOTIFICATION_DIGEST_MINUTES: z.coerce.number().int().min(1).max(720).default(15),
    /** Récapitulatifs par personne et par heure, au plus. */
    NOTIFICATION_MAX_PER_HOUR: z.coerce.number().int().min(1).max(60).default(4),
    /** Débit total des récapitulatifs, par minute. */
    NOTIFICATION_MAIL_PER_MINUTE: z.coerce.number().int().min(1).max(600).default(30),
    S3_ENDPOINT: z.string().min(1).optional(),
    S3_REGION: z.string().min(1).optional(),
    S3_BUCKET: z.string().min(1).optional(),
    S3_ACCESS_KEY_ID: z.string().min(1).optional(),
    S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
    S3_FORCE_PATH_STYLE: z.stringbool().default(false),
  })
  .superRefine((env, ctx) => {
    if (env.STORAGE_DRIVER !== "s3") return;
    for (const key of [
      "S3_ENDPOINT",
      "S3_REGION",
      "S3_BUCKET",
      "S3_ACCESS_KEY_ID",
      "S3_SECRET_ACCESS_KEY",
    ] as const) {
      if (!env[key]) {
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: `${key} is required when STORAGE_DRIVER=s3`,
        });
      }
    }
  });

export type Config = z.infer<typeof configSchema>;

export function loadConfig(env: Record<string, string | undefined>): Config {
  return configSchema.parse(env);
}
