// Every test wipes tables, so refuse to run against anything but a local database.
const url = process.env.DATABASE_URL ?? "";
const host = (() => { try { return new URL(url).hostname; } catch { return ""; } })();
if (!["localhost", "127.0.0.1", "::1"].includes(host)) {
  throw new Error(
    "Tests need DATABASE_URL pointing at a local throwaway Postgres (they delete data). " +
    "Never run them against Neon. See README: Running the tests.",
  );
}
