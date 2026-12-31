/** Ports à part : la pile de test tourne à côté des serveurs et de la base de dev. */
export const APP_URL = "http://localhost:5273";
export const API_URL = "http://localhost:3210";
export const MAILPIT_URL = "http://localhost:8126";
export const SMTP_PORT = 1126;
export const DB_PORT = 55533;
export const DATABASE_URL = `postgres://e2e:e2e@localhost:${DB_PORT}/e2e`;
export const ADMIN = { email: "admin@e2e.test", name: "Ada Admin", password: "e2e-Passw0rd" };
/** Plus long qu'une suite : un récapitulatif ne part que pour les notifications qu'un test vieillit. */
export const DIGEST_MINUTES = 720;
