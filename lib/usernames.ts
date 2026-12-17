// Username rules, shared by onboarding (and later, Preferences).
//
// A username is the fan's profile URL (/<username>), so it must never shadow a
// top-level route, and nobody gets to be "admin" or "needledrop".

/** Every top-level route folder in app/, plus a few we will want soon. */
const ROUTE_NAMES = [
  "activity", "album", "api", "artist", "market", "messages", "onboarding",
  "scan", "search", "settings", "sign-in", "sign-up", "signin", "signup",
  "login", "logout", "register", "privacy", "terms", "rules", "about", "help",
  "faq", "support", "contact", "blog", "press", "jobs", "explore", "dig",
  "social", "ezine", "e-zine", "feed", "alerts", "notes", "notifications",
  "preferences", "account", "collection", "wantlist", "mixes", "logs",
  "analytics", "record-room", "recordroom", "shows", "artists", "albums",
  "labels", "label", "release", "releases", "pressing", "pressings", "tags",
  "genre", "genres", "invite", "report", "block", "manifest", "robots",
  "sitemap", "favicon", "icons", "static", "public", "assets", "_next", "offline",
  "home", "index", "new", "edit", "delete", "me", "you", "user", "users", "fan",
  "fans", "null", "undefined",
];

/** Names that would let someone pose as the house. */
const HOUSE_NAMES = [
  "admin", "administrator", "root", "system", "staff", "mod", "moderator",
  "moderators", "official", "team", "needledrop", "needle_drop", "needledrop_fm",
  "needledropfm", "the_needledrop", "support_team", "security", "abuse",
  "postmaster", "webmaster", "hostmaster", "noreply", "no_reply", "anthropic",
  "claude",
];

const RESERVED = new Set([...ROUTE_NAMES, ...HOUSE_NAMES]);

/** The webhook gives new fans `user_<8 chars>` until they pick a name. */
export const PLACEHOLDER_PREFIX = "user_";

/** The exact name the webhook gives a fan, from their Clerk id. */
export function placeholderUsernameFor(clerkId: string): string {
  return `${PLACEHOLDER_PREFIX}${clerkId.slice(-8)}`.toLowerCase();
}

/**
 * True when a signed-in fan has no name of their own yet: no fan row, or
 * exactly the webhook's placeholder. A fan who chose e.g. "user_jazzhead"
 * under the old rules keeps it.
 */
export function isPlaceholderUsername(username: string | null | undefined, clerkId: string): boolean {
  return !username || username.toLowerCase() === placeholderUsernameFor(clerkId);
}

export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

/** Returns an error message for the fan, or null when the name is fine. */
export function usernameProblem(username: string): string | null {
  if (username.length < 3 || username.length > 30) return "Usernames are 3 to 30 characters.";
  if (!/^[a-z0-9_]+$/.test(username)) return "Only letters, numbers and underscores.";
  if (/^_|_$/.test(username)) return "Usernames can't start or end with an underscore.";
  if (username.startsWith(PLACEHOLDER_PREFIX)) return "Pick something that's yours, not one starting with user_.";
  if (RESERVED.has(username) || RESERVED.has(username.replace(/_/g, "-"))) {
    return "That name is reserved. Try another.";
  }
  return null;
}
