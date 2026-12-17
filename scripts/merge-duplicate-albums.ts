// One album per record (upgrade 1 / Own the catalog 3.1, 3.3, 3.5).
//
// Before this, a Discogs import saved the exact pressing (a release ID) as the
// album, while dig and scan saved the record (a master ID). So one record
// could be two or three albums, splitting spins, Hot right now and
// "collectors who own this". This script:
//   1. asks Discogs what each numeric album slug really is (a master and a
//      release can share a number, so the title has to agree),
//   2. records it in discogsMasterId / discogsReleaseId,
//   3. folds every pressing-album into its record's album: shelves (keeping
//      the pressing), spins, wantlists, mixes, comments and Now Spinning move
//      over, and the old address redirects to the new one.
//
// DRY RUN BY DEFAULT: prints the plan and writes merge-albums-plan.json.
// Pass --confirm to apply it. Safe to run again: albums already sorted out
// are skipped, and Discogs answers are cached in merge-albums-cache.json.
//
// Run: node --env-file=.env.local scripts/merge-duplicate-albums.ts [--confirm] [--limit=200]
// Needs DISCOGS_TOKEN. Discogs allows 60 calls a minute, so ~2 albums a second at best.

import prismaPkg from "@prisma/client";
import type { PrismaClient, Prisma } from "@prisma/client";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { pathToFileURL } from "node:url";

// ── Matching ─────────────────────────────────────────────────────────────────

function normalise(s: string): string {
  return s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "");
}

/** Same rule as lib/albumWrites.ts sameRecord: titles agree, ignoring case and punctuation. */
export function titlesAgree(a: string, b: string): boolean {
  const x = normalise(a);
  const y = normalise(b);
  if (!x || !y) return false;
  return x === y || x.includes(y) || y.includes(x);
}

export interface DiscogsFacts {
  /** Title of release <id>, or null if there's no such release. */
  releaseTitle: string | null;
  /** That release's master ID (0 / null when it has none). */
  releaseMasterId: number | null;
  /** Title of master <id>, or null if there's no such master. */
  masterTitle: string | null;
}

export type Kind =
  | { kind: "master"; masterId: string }
  | { kind: "release"; releaseId: string; masterId: string | null }
  | { kind: "unknown"; reason: string };

/** What a numeric slug is, given what Discogs says about both readings. */
export function classify(slug: string, albumTitle: string, facts: DiscogsFacts): Kind {
  // Discogs titles for releases and masters are just the album title
  const releaseFits = facts.releaseTitle !== null && titlesAgree(facts.releaseTitle, albumTitle);
  const masterFits = facts.masterTitle !== null && titlesAgree(facts.masterTitle, albumTitle);
  if (releaseFits && masterFits) {
    // The release's own master has the same number: it's that master either way
    if (String(facts.releaseMasterId) === slug) return { kind: "master", masterId: slug };
    return { kind: "unknown", reason: "both a master and a release with this number match the title" };
  }
  if (masterFits) return { kind: "master", masterId: slug };
  if (releaseFits) {
    const m = facts.releaseMasterId && facts.releaseMasterId > 0 ? String(facts.releaseMasterId) : null;
    return { kind: "release", releaseId: slug, masterId: m };
  }
  return { kind: "unknown", reason: "neither Discogs reading matches the title" };
}

// ── Merging ──────────────────────────────────────────────────────────────────

type Tx = Prisma.TransactionClient;

/**
 * Move everything that points at album `sourceId` onto `targetId`, leave a
 * redirect for the old address, and delete the source. `pressingId` is the
 * Discogs release the source album stood for, kept on fans' shelves.
 */
export async function mergeAlbumInto(
  tx: Tx,
  sourceId: string,
  targetId: string,
  pressingId: string | null,
): Promise<void> {
  if (sourceId === targetId) return;
  const source = await tx.album.findUniqueOrThrow({ where: { id: sourceId } });
  const target = await tx.album.findUniqueOrThrow({ where: { id: targetId } });

  // Shelves: one row per fan per album. Keep the pressing and featured spot.
  for (const row of await tx.collection.findMany({ where: { albumId: sourceId } })) {
    const theirs = await tx.collection.findUnique({
      where: { userId_albumId: { userId: row.userId, albumId: targetId } },
    });
    const pressing = row.pressingId ?? pressingId;
    if (theirs) {
      await tx.collection.update({
        where: { id: theirs.id },
        data: {
          pressingId: theirs.pressingId ?? pressing,
          condition: theirs.condition ?? row.condition,
          addedAt: row.addedAt < theirs.addedAt ? row.addedAt : theirs.addedAt,
          ...(row.isFeatured && !theirs.isFeatured
            ? { isFeatured: true, featuredPosition: row.featuredPosition }
            : {}),
        },
      });
      await tx.collection.delete({ where: { id: row.id } });
    } else {
      await tx.collection.update({ where: { id: row.id }, data: { albumId: targetId, pressingId: pressing } });
    }
  }

  // Wantlists: one row per fan per album.
  for (const row of await tx.wantlist.findMany({ where: { albumId: sourceId } })) {
    const dup = await tx.wantlist.findUnique({ where: { userId_albumId: { userId: row.userId, albumId: targetId } } });
    if (dup) await tx.wantlist.delete({ where: { id: row.id } });
    else await tx.wantlist.update({ where: { id: row.id }, data: { albumId: targetId } });
  }

  // Mixes: one slot per album per mix.
  for (const row of await tx.mixItem.findMany({ where: { albumId: sourceId } })) {
    const dup = await tx.mixItem.findUnique({ where: { mixId_albumId: { mixId: row.mixId, albumId: targetId } } });
    if (dup) await tx.mixItem.delete({ where: { id: row.id } });
    else await tx.mixItem.update({ where: { id: row.id }, data: { albumId: targetId } });
  }

  await tx.listeningLog.updateMany({ where: { albumId: sourceId }, data: { albumId: targetId } });
  await tx.albumComment.updateMany({ where: { albumId: sourceId }, data: { albumId: targetId } });
  await tx.pressing.updateMany({ where: { albumId: sourceId }, data: { albumId: targetId } });
  await tx.user.updateMany({ where: { nowSpinning: sourceId }, data: { nowSpinning: targetId } });

  // Old links keep working, including links to albums merged into the source before
  await tx.albumRedirect.updateMany({ where: { albumId: sourceId }, data: { albumId: targetId } });
  await tx.albumRedirect.upsert({
    where: { discogsId: source.discogsId },
    create: { discogsId: source.discogsId, albumId: targetId },
    update: { albumId: targetId },
  });

  // Fill what the target lacks; never overwrite.
  const fill: Prisma.AlbumUpdateInput = {};
  if (!target.coverUrl && source.coverUrl) fill.coverUrl = source.coverUrl;
  if (!target.label && source.label) fill.label = source.label;
  if (!target.genre && source.genre) fill.genre = source.genre;
  if (target.genres.length === 0 && source.genres.length > 0) fill.genres = source.genres;
  if (target.releaseYear == null && source.releaseYear != null) fill.releaseYear = source.releaseYear;
  if (!target.mbid && source.mbid) fill.mbid = source.mbid;
  if (!target.artistMbid && source.artistMbid) fill.artistMbid = source.artistMbid;
  if (target.durationMs == null && source.durationMs != null) fill.durationMs = source.durationMs;

  await tx.album.delete({ where: { id: sourceId } });
  if (Object.keys(fill).length > 0) await tx.album.update({ where: { id: targetId }, data: fill });
}

// ── Planning ─────────────────────────────────────────────────────────────────

export interface AlbumRow {
  id: string;
  discogsId: string;
  title: string;
  artist: string;
  discogsMasterId: string | null;
}

export type Step =
  | { action: "mark-master"; albumId: string; slug: string; title: string; masterId: string }
  | { action: "mark-release"; albumId: string; slug: string; title: string; releaseId: string }
  | { action: "rekey"; albumId: string; slug: string; title: string; masterId: string; releaseId: string }
  | { action: "merge"; albumId: string; slug: string; title: string; intoAlbumId: string; intoSlug: string; releaseId: string }
  | { action: "skip"; albumId: string; slug: string; title: string; reason: string };

/**
 * Turn classifications into steps. Each record ends up as one album, slugged
 * by its master ID: an existing master album wins; otherwise the first
 * pressing-album of that master is re-keyed to it and the rest merge in.
 */
export function plan(albums: AlbumRow[], kinds: Map<string, Kind>): Step[] {
  const steps: Step[] = [];
  // master ID -> album that will represent the record
  const home = new Map<string, { albumId: string; slug: string }>();
  const bySlug = new Map(albums.map((a) => [a.discogsId, a]));

  for (const a of albums) {
    if (a.discogsMasterId) home.set(a.discogsMasterId, { albumId: a.id, slug: a.discogsId });
  }
  for (const a of albums) {
    const k = kinds.get(a.id);
    if (k?.kind === "master" && !home.has(k.masterId)) {
      home.set(k.masterId, { albumId: a.id, slug: a.discogsId });
    }
  }

  for (const a of albums) {
    const k = kinds.get(a.id);
    const base = { albumId: a.id, slug: a.discogsId, title: `${a.artist} — ${a.title}` };
    if (!k) continue;
    if (k.kind === "unknown") { steps.push({ action: "skip", ...base, reason: k.reason }); continue; }
    if (k.kind === "master") {
      if (!a.discogsMasterId) {
        const h = home.get(k.masterId);
        if (h && h.albumId !== a.id) {
          // Two albums claim one master (shouldn't happen): fold this one in
          steps.push({ action: "merge", ...base, intoAlbumId: h.albumId, intoSlug: h.slug, releaseId: "" });
        } else {
          steps.push({ action: "mark-master", ...base, masterId: k.masterId });
        }
      }
      continue;
    }
    // A pressing
    if (!k.masterId) { steps.push({ action: "mark-release", ...base, releaseId: k.releaseId }); continue; }
    const h = home.get(k.masterId);
    if (h) {
      steps.push({ action: "merge", ...base, intoAlbumId: h.albumId, intoSlug: h.slug, releaseId: k.releaseId });
    } else {
      const slugTaken = bySlug.has(k.masterId);
      if (slugTaken) {
        steps.push({ action: "skip", ...base, reason: `slug ${k.masterId} belongs to a different record` });
        continue;
      }
      home.set(k.masterId, { albumId: a.id, slug: k.masterId });
      steps.push({ action: "rekey", ...base, masterId: k.masterId, releaseId: k.releaseId });
    }
  }
  return steps;
}

/** Apply one step in its own transaction. */
export async function applyStep(prisma: PrismaClient, step: Step): Promise<void> {
  if (step.action === "skip") return;
  await prisma.$transaction(async (tx) => {
    if (step.action === "mark-master") {
      await tx.album.update({ where: { id: step.albumId }, data: { discogsMasterId: step.masterId } });
    } else if (step.action === "mark-release") {
      await tx.album.update({ where: { id: step.albumId }, data: { discogsReleaseId: step.releaseId } });
      await tx.collection.updateMany({ where: { albumId: step.albumId, pressingId: null }, data: { pressingId: step.releaseId } });
    } else if (step.action === "rekey") {
      await tx.collection.updateMany({ where: { albumId: step.albumId, pressingId: null }, data: { pressingId: step.releaseId } });
      await tx.album.update({
        where: { id: step.albumId },
        data: { discogsId: step.masterId, discogsMasterId: step.masterId, discogsReleaseId: null },
      });
      await tx.albumRedirect.upsert({
        where: { discogsId: step.slug },
        create: { discogsId: step.slug, albumId: step.albumId },
        update: { albumId: step.albumId },
      });
    } else if (step.action === "merge") {
      await mergeAlbumInto(tx, step.albumId, step.intoAlbumId, step.releaseId || null);
    }
  }, { timeout: 30_000 });
}

// ── Discogs ──────────────────────────────────────────────────────────────────

const CACHE_FILE = "merge-albums-cache.json";
const PLAN_FILE = "merge-albums-plan.json";

async function discogsGet(path: string, token: string): Promise<{ title?: string; master_id?: number } | null> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(`https://api.discogs.com${path}`, {
      headers: { Authorization: `Discogs token=${token}`, "User-Agent": "NeedleDrop/1.0 merge-duplicate-albums" },
    });
    if (res.status === 404) return null;
    if (res.ok) return res.json();
    if (res.status === 429 || res.status >= 500) {
      await new Promise((r) => setTimeout(r, 5_000 * (attempt + 1)));
      continue;
    }
    throw new Error(`Discogs ${path}: HTTP ${res.status}`);
  }
  throw new Error(`Discogs ${path}: gave up after retries`);
}

async function factsFor(slug: string, token: string): Promise<DiscogsFacts> {
  const release = await discogsGet(`/releases/${slug}`, token);
  await new Promise((r) => setTimeout(r, 1_100));
  const master = await discogsGet(`/masters/${slug}`, token);
  await new Promise((r) => setTimeout(r, 1_100));
  return {
    releaseTitle: release?.title ?? null,
    releaseMasterId: release?.master_id ?? null,
    masterTitle: master?.title ?? null,
  };
}

async function main() {
  const { PrismaClient } = prismaPkg;
  const prisma = new PrismaClient();
  const confirm = process.argv.includes("--confirm");
  const limitArg = process.argv.find((a) => a.startsWith("--limit="));
  const limit = limitArg ? parseInt(limitArg.split("=")[1], 10) : Infinity;
  const token = process.env.DISCOGS_TOKEN;
  if (!token) throw new Error("DISCOGS_TOKEN is not set");

  const cache: Record<string, DiscogsFacts> = existsSync(CACHE_FILE)
    ? JSON.parse(readFileSync(CACHE_FILE, "utf8"))
    : {};

  // Every numeric-slug album; ones already sorted out only serve as merge targets
  const albums: AlbumRow[] = await prisma.$queryRaw`
    SELECT id, "discogsId", title, artist, "discogsMasterId"
    FROM "Album"
    WHERE "discogsId" ~ '^[0-9]+$' OR "discogsMasterId" IS NOT NULL`;
  const unsorted = albums.filter((a) => /^\d+$/.test(a.discogsId) && !a.discogsMasterId);
  console.log(`${albums.length} Discogs albums; ${unsorted.length} not yet sorted out.`);

  const kinds = new Map<string, Kind>();
  let asked = 0;
  for (const a of unsorted) {
    if (!cache[a.discogsId]) {
      if (asked >= limit) break;
      cache[a.discogsId] = await factsFor(a.discogsId, token);
      asked++;
      if (asked % 20 === 0) {
        writeFileSync(CACHE_FILE, JSON.stringify(cache));
        console.log(`  asked Discogs about ${asked}…`);
      }
    }
    kinds.set(a.id, classify(a.discogsId, a.title, cache[a.discogsId]));
  }
  writeFileSync(CACHE_FILE, JSON.stringify(cache));

  const steps = plan(albums, kinds);
  writeFileSync(PLAN_FILE, JSON.stringify(steps, null, 2));
  const count = (k: Step["action"]) => steps.filter((s) => s.action === k).length;
  console.log(
    `Plan: ${count("merge")} merge, ${count("rekey")} re-key to master, ` +
      `${count("mark-master")} mark as master, ${count("mark-release")} mark as pressing-only, ${count("skip")} skip.`,
  );
  for (const s of steps.filter((x) => x.action === "merge").slice(0, 15)) {
    if (s.action === "merge") console.log(`  merge ${s.slug} (${s.title}) into ${s.intoSlug}`);
  }
  console.log(`Full plan in ${PLAN_FILE}.`);

  if (!confirm) {
    console.log("Dry run: nothing changed. Re-run with --confirm to apply.");
    await prisma.$disconnect();
    return;
  }

  let done = 0;
  for (const step of steps) {
    try {
      await applyStep(prisma, step);
      done++;
    } catch (err) {
      console.error(`  failed on ${step.slug} (${step.action}):`, err instanceof Error ? err.message : err);
    }
  }
  console.log(`Applied ${done} of ${steps.length} steps.`);
  await prisma.$disconnect();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
