import { z } from "zod";

const configSchema = z.object({
  DATABASE_URL: z.string().min(1),
  APP_URL: z.url(),
  API_URL: z.url(),
  SMTP_URL: z.string().min(1),
  AUTH_SECRET: z.string().min(16),
});

export type Config = z.infer<typeof configSchema>;

export function loadConfig(env: Record<string, string | undefined>): Config {
  return configSchema.parse(env);
}
