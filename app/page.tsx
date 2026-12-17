import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { isPlaceholderUsername } from "@/lib/usernames";
import { auth } from "@clerk/nextjs/server";
import { prisma } from "@/lib/prisma";
import { isOnAir, onAirCutoff } from "@/lib/nowSpinning";
import { daysAgo, getHotRightNow, hoursAgo, physicalSpinWhere } from "@/lib/hot";

// Logged-out landing page. Signed-in fans are sent to their profile.

const LATEST_COUNT = 10;
const ON_AIR_COUNT = 5;
const MIX_COUNT = 3;

function timeAgo(date: Date): string {
  const mins = Math.max(1, Math.round((Date.now() - date.getTime()) / 60000));
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.round(hrs / 24)}d ago`;
}

function albumHref(discogsId: string) {
  return `/album/${encodeURIComponent(discogsId)}`;
}

function Cover({ url, title, size }: { url: string | null; title: string; size?: number }) {
  const box = size
    ? { width: size, height: size, flexShrink: 0 }
    : { width: "100%", aspectRatio: "1 / 1" };
  return (
    <div className="nd-cover" style={box}>
      {url ? (
        <Image src={url} alt={title} fill sizes={size ? `${size}px` : "(max-width: 600px) 50vw, 220px"} className="object-cover" unoptimized />
      ) : null}
    </div>
  );
}

type OnAirRow = {
  key: string;
  username: string;
  album: { title: string; artist: string; coverUrl: string | null; discogsId: string } | null;
  format: string | null;
  at: Date;
};

async function getOnAir(): Promise<{ live: boolean; rows: OnAirRow[] }> {
  // Fans whose record is still playing (on air for the album's running time)
  const maybeLive = await prisma.user.findMany({
    where: { nowSpinning: { not: null }, nowSpinningAt: { gte: onAirCutoff() } },
    orderBy: { nowSpinningAt: "desc" },
    select: { id: true, username: true, nowSpinning: true, nowSpinningAt: true },
    take: ON_AIR_COUNT * 4,
  });
  const albums = maybeLive.length > 0
    ? await prisma.album.findMany({
        where: { id: { in: maybeLive.map((u) => u.nowSpinning!) } },
        select: { id: true, title: true, artist: true, coverUrl: true, discogsId: true, durationMs: true },
      })
    : [];
  const byId = new Map(albums.map((a) => [a.id, a]));
  const liveUsers = maybeLive
    .filter((u) => isOnAir(u.nowSpinningAt, byId.get(u.nowSpinning!)))
    .slice(0, ON_AIR_COUNT);

  if (liveUsers.length > 0) {
    return {
      live: true,
      rows: liveUsers.map((u) => ({
        key: u.id,
        username: u.username,
        album: (() => {
          const a = byId.get(u.nowSpinning!)!;
          return { title: a.title, artist: a.artist, coverUrl: a.coverUrl, discogsId: a.discogsId };
        })(),
        format: null,
        at: u.nowSpinningAt!,
      })),
    };
  }

  // Nobody on air: fall back to the last 24 hours of physical spins, one per fan
  const recent = await prisma.listeningLog.findMany({
    where: { ...physicalSpinWhere, playedAt: { gte: hoursAgo(24) } },
    orderBy: { playedAt: "desc" },
    take: 30,
    select: {
      id: true,
      userId: true,
      format: true,
      playedAt: true,
      user: { select: { username: true } },
      album: { select: { title: true, artist: true, coverUrl: true, discogsId: true } },
    },
  });
  const seen = new Set<string>();
  const rows: OnAirRow[] = [];
  for (const l of recent) {
    if (seen.has(l.userId)) continue;
    seen.add(l.userId);
    rows.push({ key: l.id, username: l.user.username, album: l.album, format: l.format, at: l.playedAt });
    if (rows.length === ON_AIR_COUNT) break;
  }
  return { live: false, rows };
}

export default async function Home() {
  const { userId: clerkId } = await auth();
  if (clerkId) {
    const user = await prisma.user.findUnique({ where: { clerkId }, select: { username: true } });
    // No fan row yet, or still the placeholder name: pick a real one first.
    if (isPlaceholderUsername(user?.username, clerkId)) redirect("/onboarding");
    redirect(`/${user!.username}`);
  }

  const [latest, hot, mixes, onAir] = await Promise.all([
    // Latest drops: records added to any collection in the last 7 days
    prisma.collection.findMany({
      where: { addedAt: { gte: daysAgo(7) } },
      orderBy: { addedAt: "desc" },
      take: LATEST_COUNT,
      distinct: ["albumId"],
      select: {
        id: true,
        addedAt: true,
        user: { select: { username: true } },
        album: { select: { title: true, artist: true, coverUrl: true, discogsId: true } },
      },
    }),
    getHotRightNow({ limit: 5 }),
    // Featured mixes: recently updated public mixes that have records in them
    prisma.mix.findMany({
      where: { isPublic: true, items: { some: {} } },
      orderBy: { updatedAt: "desc" },
      take: MIX_COUNT,
      select: {
        id: true,
        title: true,
        description: true,
        user: { select: { username: true } },
        items: {
          take: 4,
          orderBy: { position: "asc" },
          select: { album: { select: { coverUrl: true, title: true } } },
        },
        _count: { select: { items: true } },
      },
    }),
    getOnAir(),
  ]);

  return (
    <div className="nd-land">
      {/* Hero */}
      <section className="nd-land-hero">
        <div className="nd-land-hero-copy">
          <div className="ms-label" style={{ color: "var(--skin-muted)", fontSize: 12 }}>{"// For people who own their music"}</div>
          <h1 className="nd-land-h1">
            The social network for <em>record collectors.</em>
          </h1>
          <p className="nd-land-lede">
            Log every spin, put your shelves on show, and dig through other fans&apos; crates.
            Vinyl, CD and cassette come first here. No algorithm, just people with good taste.
          </p>
          <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
            <Link href="/sign-up" className="ms-btn fill nd-cta">Start collecting</Link>
            <Link href="#latest" className="ms-btn nd-cta-ghost">Look around first</Link>
          </div>
          <p style={{ margin: 0, fontSize: 13, color: "var(--skin-muted)" }}>
            Free. Bring your collection over from Discogs in one step.
          </p>
        </div>

        {onAir.rows.length > 0 && (
          <div className="ms-box nd-land-onair">
            <div className="ms-bar">
              <span style={{ display: "inline-flex", alignItems: "center", gap: 8, flex: 1 }}>
                {onAir.live ? "On air now" : "Recently spun"}
                {onAir.live && <span className="ms-onair"><span className="d" /></span>}
              </span>
              <span style={{ fontWeight: 400 }}>{onAir.live ? "Last hour" : "Last 24 hours"}</span>
            </div>
            {onAir.rows.map((r) => (
              <Link key={r.key} href={`/${r.username}`} className="ms-rail-row" style={{ textDecoration: "none" }}>
                <Cover url={r.album?.coverUrl ?? null} title={r.album?.title ?? ""} size={48} />
                <div style={{ flex: 1 }}>
                  <div className="nm nd-serif" style={{ fontSize: 16, fontWeight: 600 }}>{r.album?.title ?? "Spinning now"}</div>
                  <div className="sub">
                    {r.album ? `${r.album.artist} · ` : ""}<b style={{ color: "var(--skin-text)" }}>{r.username}</b>
                  </div>
                </div>
                <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 4, flexShrink: 0 }}>
                  {r.format && <span className="ms-fmt" style={{ fontSize: 12 }}>{r.format}</span>}
                  <span className="ms-time" style={{ fontSize: 12, color: "var(--skin-muted)" }}>{timeAgo(r.at)}</span>
                </div>
              </Link>
            ))}
            <div style={{ padding: "12px 14px", fontSize: 13, color: "var(--skin-muted)" }}>
              Fans set Now Spinning when the needle drops.
            </div>
          </div>
        )}
      </section>

      {/* How it works */}
      <section className="nd-land-section" style={{ paddingTop: 0 }}>
        <div className="ms-box nd-land-steps">
          <div>
            <div className="ms-label" style={{ color: "var(--skin-muted)", fontSize: 12 }}>01 / Scan it in</div>
            <h2 className="nd-land-h3">Scan the barcode on the sleeve</h2>
            <p>Use your phone camera, or dig for any album by name. Already on Discogs? Import the lot.</p>
          </div>
          <div>
            <div className="ms-label" style={{ color: "var(--skin-muted)", fontSize: 12 }}>02 / Drop the needle</div>
            <h2 className="nd-land-h3">Log what you&apos;re spinning</h2>
            <p>Every spin lands in your listening history and shows on your profile as Now Spinning.</p>
          </div>
          <div>
            <div className="ms-label" style={{ color: "var(--skin-muted)", fontSize: 12 }}>03 / Show your shelves</div>
            <h2 className="nd-land-h3">Your collection is your profile</h2>
            <p>Pick a Top 5, write about records, build Mixes and choose a skin that looks like your stereo.</p>
          </div>
        </div>
      </section>

      {/* Latest drops */}
      {latest.length > 0 && (
        <section id="latest" className="nd-land-section">
          <div className="ms-box">
            <div className="ms-bar">Latest drops · last 7 days</div>
            <div className="nd-land-grid">
              {latest.map((c) => (
                <Link key={c.id} href={albumHref(c.album.discogsId)} className="nd-land-tile">
                  <Cover url={c.album.coverUrl} title={c.album.title} />
                  <div style={{ minWidth: 0 }}>
                    <div className="nd-serif nd-trunc" style={{ fontSize: 16, fontWeight: 600, lineHeight: 1.2 }}>{c.album.title}</div>
                    <div className="nd-trunc" style={{ fontSize: 13, color: "var(--skin-muted)" }}>{c.album.artist}</div>
                    <div className="ms-time" style={{ fontSize: 12, color: "var(--skin-muted)", marginTop: 4 }}>
                      {c.user.username} · {timeAgo(c.addedAt)}
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Hot right now + Featured mixes */}
      {(hot.length > 0 || mixes.length > 0) && (
        <section className="nd-land-section nd-land-pair">
          {hot.length > 0 && (
            <div className="ms-box">
              <div className="ms-bar hot">Hot right now · this week</div>
              {hot.map(({ album, spins }, i) => (
                <Link key={album.id} href={albumHref(album.discogsId)} className="ms-rail-row" style={{ textDecoration: "none", padding: "14px" }}>
                  <span className="rk" style={{ color: "var(--skin-muted)" }}>{String(i + 1).padStart(2, "0")}</span>
                  <Cover url={album.coverUrl} title={album.title} size={44} />
                  <div style={{ flex: 1 }}>
                    <div className="nm">{album.title}</div>
                    <div className="sub">{album.artist}</div>
                  </div>
                  <span className="nd-mono" style={{ fontWeight: 700, fontSize: 13, flexShrink: 0 }} title={`${spins} spins this week`}>↻ {spins}</span>
                </Link>
              ))}
            </div>
          )}

          {mixes.length > 0 && (
            <div className="ms-box">
              <div className="ms-bar">Featured mixes</div>
              {mixes.map((m) => (
                <Link key={m.id} href={`/${m.user.username}/mixes/${m.id}`} className="ms-mix" style={{ textDecoration: "none", alignItems: "stretch" }}>
                  <div className="nd-land-mixart">
                    {[0, 1, 2, 3].map((i) => {
                      const a = m.items[i]?.album;
                      return (
                        <div key={i} style={{ position: "relative", background: "var(--skin-surface-raised)" }}>
                          {a?.coverUrl && <Image src={a.coverUrl} alt="" fill sizes="52px" className="object-cover" unoptimized />}
                        </div>
                      );
                    })}
                  </div>
                  <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 4 }}>
                    <div className="ti" style={{ fontSize: 19 }}>{m.title}</div>
                    {m.description && <div className="sub nd-clamp2">{m.description}</div>}
                    <div className="ms-time" style={{ fontSize: 12, color: "var(--skin-muted)", marginTop: "auto" }}>
                      {m.user.username} · {m._count.items} records
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </section>
      )}

      {/* What we won't do */}
      <section className="nd-land-section">
        <div className="ms-box nd-land-promises">
          <div>
            <div className="ms-label" style={{ color: "var(--skin-text)", fontWeight: 700, fontSize: 12 }}>{"// No algorithm"}</div>
            <p>What you see is what fans are actually spinning, in order. Humans curate here.</p>
          </div>
          <div>
            <div className="ms-label" style={{ color: "var(--skin-text)", fontWeight: 700, fontSize: 12 }}>{"// No ads in the mix"}</div>
            <p>Advertisers never decide what gets surfaced. Not now, not later.</p>
          </div>
          <div>
            <div className="ms-label" style={{ color: "var(--skin-text)", fontWeight: 700, fontSize: 12 }}>{"// Your data stays yours"}</div>
            <p>We will never sell your listening history to anyone.</p>
          </div>
        </div>
      </section>

      {/* Closing call to action */}
      <section className="nd-land-section nd-land-close">
        <h2 className="nd-land-h2">Your records deserve better than a spreadsheet.</h2>
        <p className="nd-land-lede" style={{ fontSize: 17 }}>Set up your shelves in a few minutes. Your first spin is one scan away.</p>
        <Link href="/sign-up" className="ms-btn fill nd-cta">Start collecting</Link>
      </section>
    </div>
  );
}
