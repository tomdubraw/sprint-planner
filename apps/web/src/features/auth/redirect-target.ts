const RESET_KEY = "sp.resetRedirect";
/** Longer than the link of the e-mail: another one may be asked for once it has expired. */
const RESET_LIFETIME_MS = 24 * 3_600_000;

const normalized = (email: string) => email.trim().toLowerCase();

/**
 * Keeps the page asked for before a forgotten password until the next sign-in. With its address: it
 * must not lead another account there. In the browser, never in the e-mail: anyone may ask for one
 * to be sent to somebody else.
 */
export function keepResetRedirect(email: string, redirect: string) {
  // First: a full storage refuses the new page and would keep the old one.
  localStorage.removeItem(RESET_KEY);
  const until = Date.now() + RESET_LIFETIME_MS;
  localStorage.setItem(RESET_KEY, JSON.stringify({ email: normalized(email), redirect, until }));
}

type Kept = { email: string; redirect: string; until: number };

/** What cannot be read is not a page: it must not make a successful sign-in look failed. */
function parseKept(stored: string): Kept | null {
  try {
    return JSON.parse(stored) as Kept | null;
  } catch {
    return null;
  }
}

/** The page kept for `email`, if any. Forgotten in every case. */
export function takeResetRedirect(email: string): string | undefined {
  const stored = localStorage.getItem(RESET_KEY);
  localStorage.removeItem(RESET_KEY);
  const kept = stored === null ? null : parseKept(stored);
  return kept?.email === normalized(email) && Date.now() < kept.until ? kept.redirect : undefined;
}

/**
 * Where to go after signing in: `value` when it is a path of this site other than the login page,
 * home otherwise. The checks bear on the parsed path, the one followed: `/x/..//host` reads as a
 * path here and parses to `//host`.
 */
export function redirectTarget(value: string | undefined): string {
  const { origin } = window.location;
  if (!value?.startsWith("/") || !URL.canParse(value, origin)) return "/";
  const url = new URL(value, origin);
  // The router ignores the case and a trailing slash.
  if (url.origin !== origin || url.pathname.startsWith("//") || /^\/login\/*$/i.test(url.pathname))
    return "/";
  return url.pathname + url.search;
}
