import { cache } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { auth } from "@clerk/nextjs/server";
import AudioSetupEditor from "@/components/AudioSetupEditor";
import FeaturedGrid from "@/components/FeaturedGrid";
import TopFiveGrid from "@/components/TopFiveGrid";
import FollowButton from "@/components/FollowButton";
import MessageButton from "@/components/MessageButton";
import QuickLogWidget from "@/components/QuickLogWidget";
import ProfileShareLink from "@/components/ProfileShareLink";
import NowSpinningBox, { type LastSpin, type SpinAlbum } from "@/components/NowSpinningBox";
import ProfileCollection, { type ShelfItem } from "@/components/ProfileCollection";
import NewMixButton from "@/components/NewMixButton";
import Guestbook from "@/components/Guestbook";
import { GUESTBOOK_SHOWN } from "@/lib/guestbook";
import { SITE_HOST, SITE_URL } from "@/lib/site";
import { getSkin, skinToVars } from "@/lib/skins";
import { refreshNowPlaying, type NowPlayingInfo } from "@/lib/spotify-server";
import { SPOTIFY_ENABLED } from "@/lib/features";
import { isOnAir, spinLengthMs } from "@/lib/nowSpinning";
import { normaliseFormat } from "@/lib/formats";

interface ProfilePageProps {
  params: Promise<{ username: string }>;
}

// cache(): generateMetadata and the page share one query per request.
// select, not include: a public page never loads tokens or payment ids.
const getProfileUser = cache((username: string) =>
  prisma.user.findUnique({
    where: { username },
    select: {
      id: true,
      username: true,
      bio: true,
      avatarUrl: true,
      createdAt: true,
      skin: true,
      nowSpinning: true,
      nowSpinningAt: true,
      spotifyConnected: true,
      audioSetup: true,
      _count: { select: { followers: true, following: true } },
      logs: {
        where: { userDeleted: false },
        orderBy: { playedAt: "desc" },
        take: 7,
        select: {
          id: true,
          albumId: true,
          playedAt: true,
          album: { select: { discogsId: true, title: true, artist: true, coverUrl: true } },
        },
      },
      collection: {
        orderBy: { addedAt: "desc" },
        select: {
          id: true,
          albumId: true,
          addedAt: true,
          isFeatured: true,
          featuredPosition: true,
          pressingId: true,
          album: {
            select: {
              discogsId: true, title: true, artist: true, artistMbid: true, releaseYear: true,
              coverUrl: true, label: true, genre: true,
            },
          },
        },
      },
      wantlist: {
        orderBy: { addedAt: "desc" },
        select: { id: true, albumId: true, album: { select: { discogsId: true, title: true, artist: true, coverUrl: true } } },
      },
      mixes: {
        orderBy: { updatedAt: "desc" },
        select: {
          id: true,
          title: true,
          isPublic: true,
          createdAt: true,
          coverUrl: true,
          items: {
            orderBy: { position: "asc" },
            take: 4,
            select: { album: { select: { coverUrl: true, title: true } } },
          },
          _count: { select: { items: true } },
        },
      },
    },
  })
);

/** One clock reading per request, shared by every box that shows a time. */
const requestTime = cache(() => Date.now());

const getListenCount = cache((userId: string) =>
  prisma.listeningLog.count({ where: { userId, userDeleted: false } })
);

const getAlbumById = cache((id: string) =>
  prisma.album.findUnique({
    where: { id },
    select: { id: true, discogsId: true, title: true, artist: true, coverUrl: true, durationMs: true },
  })
);

export async function generateMetadata({ params }: ProfilePageProps): Promise<Metadata> {
  const { username } = await params;
  const user = await getProfileUser(username);
  if (!user) return { title: "Fan not found" };

  const listens = await getListenCount(user.id);
  const parts = [
    `${user.collection.length.toLocaleString()} records`,
    `${listens.toLocaleString()} listens`,
  ];
  if (user.nowSpinning) {
    const album = await getAlbumById(user.nowSpinning);
    if (album && isOnAir(user.nowSpinningAt, album)) parts.push(`Now spinning: ${album.artist} — ${album.title}`);
  }
  let description = parts.join(" · ");
  // Room for the bio? Share previews show ~200 characters.
  if (user.bio && description.length + user.bio.length + 5 <= 200) {
    description = `“${user.bio}” · ${description}`;
  }

  return {
    title: user.username,
    description,
    openGraph: { title: `${user.username} on NeedleDrop`, description, siteName: "NeedleDrop", type: "profile", url: `/${user.username}` },
    twitter: { card: "summary_large_image", title: `${user.username} on NeedleDrop`, description },
  };
}

export default async function ProfilePage({ params }: ProfilePageProps) {
  const { username } = await params;
  const { userId: clerkId } = await auth();

  const user = await getProfileUser(username);
  if (!user) notFound();

  const currentUser = clerkId
    ? await prisma.user.findUnique({ where: { clerkId }, select: { id: true } })
    : null;
  const isOwnProfile = currentUser?.id === user.id;

  const pressingIds = user.collection.map((c) => c.pressingId).filter((id): id is string => !!id);
  const wanted = user.wantlist[0] ?? null;

  const [
    totalMsResult, listensLogged, spinCounts, pressings, logFormats, crateMates, latestEntry, isFollowing, wantedOwners, guestbook,
  ] = await Promise.all([
    prisma.listeningLog.aggregate({ where: { userId: user.id, userDeleted: false }, _sum: { durationMs: true } }),
    getListenCount(user.id),
    prisma.listeningLog.groupBy({ by: ["albumId"], where: { userId: user.id, userDeleted: false }, _count: { albumId: true } }),
    pressingIds.length
      ? prisma.pressing.findMany({ where: { discogsReleaseId: { in: pressingIds } }, select: { discogsReleaseId: true, format: true } })
      : Promise.resolve([]),
    // The format the fan last logged each record on, for copies without a known pressing
    prisma.listeningLog.findMany({
      where: { userId: user.id, userDeleted: false, format: { not: null } },
      orderBy: [{ albumId: "asc" }, { playedAt: "desc" }],
      distinct: ["albumId"],
      select: { albumId: true, format: true },
    }),
    // Top 8: the first eight fans they started listening to
    prisma.follow.findMany({
      where: { followerId: user.id },
      orderBy: { createdAt: "asc" },
      take: 8,
      select: { following: { select: { username: true, avatarUrl: true } } },
    }),
    prisma.listeningLog.findFirst({
      where: { userId: user.id, userDeleted: false, AND: [{ review: { not: null } }, { review: { not: "" } }] },
      orderBy: { playedAt: "desc" },
      select: { review: true, playedAt: true, album: { select: { discogsId: true, title: true, artist: true } } },
    }),
    currentUser && !isOwnProfile
      ? prisma.follow.findUnique({ where: { followerId_followingId: { followerId: currentUser.id, followingId: user.id } }, select: { id: true } })
      : Promise.resolve(null),
    wanted
      ? prisma.collection.count({ where: { albumId: wanted.albumId, userId: { not: user.id } } })
      : Promise.resolve(0),
    // Null hides the box, e.g. in the minutes between deploy and the guestbook migration
    Promise.all([
      prisma.guestbookEntry.findMany({
        where: { profileId: user.id },
        orderBy: { createdAt: "desc" },
        take: GUESTBOOK_SHOWN,
        select: { id: true, body: true, createdAt: true, authorId: true, author: { select: { username: true } } },
      }),
      prisma.guestbookEntry.count({ where: { profileId: user.id } }),
    ]).catch(() => null),
  ]);

  const recordsOwned = user.collection.length;
  const hoursListened = Math.round(Number(totalMsResult._sum.durationMs ?? BigInt(0)) / 3_600_000);

  // ── Now spinning: the album, for its running time, then "Last spun" ──
  let nsAlbum: SpinAlbum | null = null;
  let nsStartedAt: Date | null = null;
  let nsLengthMs = spinLengthMs(null);

  let nowPlaying: NowPlayingInfo | null = null;
  if (SPOTIFY_ENABLED && user.spotifyConnected) {
    try { nowPlaying = await refreshNowPlaying(user.id); } catch { /* Spotify unreachable */ }
  }
  if (nowPlaying) {
    nsAlbum = { discogsId: nowPlaying.discogsId, title: nowPlaying.title, artist: nowPlaying.artist, coverUrl: nowPlaying.coverUrl };
    nsStartedAt = new Date();
  } else if (user.nowSpinning && user.nowSpinningAt) {
    const a = await getAlbumById(user.nowSpinning);
    if (a) {
      nsAlbum = { discogsId: a.discogsId, title: a.title, artist: a.artist, coverUrl: a.coverUrl };
      nsStartedAt = user.nowSpinningAt;
      nsLengthMs = spinLengthMs(a);
    }
  }
  // Nothing set as Now Spinning, or a newer spin logged since? Their latest
  // logged spin is what's playing, or was last.
  let nsLogId: string | null = null;
  const newerLog = user.logs[0] && (!nsStartedAt || user.logs[0].playedAt.getTime() > nsStartedAt.getTime() + 5 * 60_000);
  if (!nowPlaying && newerLog) {
    const l = user.logs[0];
    const a = await getAlbumById(l.albumId);
    nsAlbum = l.album;
    nsStartedAt = l.playedAt;
    nsLengthMs = spinLengthMs(a);
    nsLogId = l.id;
  } else if (user.nowSpinning) {
    // The log that went with setting Now Spinning: don't repeat it in the last five
    nsLogId = user.logs.find((l) => l.albumId === user.nowSpinning && nsStartedAt && Math.abs(l.playedAt.getTime() - nsStartedAt.getTime()) < 5 * 60_000)?.id ?? null;
  }
  const last5: LastSpin[] = user.logs
    .filter((l) => l.id !== nsLogId)
    .slice(0, 5)
    .map((l) => ({ id: l.id, playedAt: l.playedAt.toISOString(), album: l.album }));

  // ── The shelf ──
  const formatByPressing = new Map(pressings.map((p) => [p.discogsReleaseId, normaliseFormat(p.format)]));
  const formatByAlbum = new Map(logFormats.map((l) => [l.albumId, normaliseFormat(l.format)]));
  const spinsByAlbum = new Map(spinCounts.map((s) => [s.albumId, s._count.albumId]));
  const shelf: ShelfItem[] = user.collection.map((c) => ({
    id: c.id,
    addedAt: c.addedAt.toISOString(),
    isFeatured: c.isFeatured,
    format: (c.pressingId ? formatByPressing.get(c.pressingId) : null) ?? formatByAlbum.get(c.albumId) ?? null,
    spins: spinsByAlbum.get(c.albumId) ?? 0,
    album: c.album,
  }));

  const featured = user.collection
    .filter((c) => c.isFeatured)
    .sort((a, b) => (a.featuredPosition ?? 999) - (b.featuredPosition ?? 999))
    .slice(0, 5);

  // Private mixes show only on their owner's own profile.
  const mixes = isOwnProfile ? user.mixes : user.mixes.filter((m) => m.isPublic);
  const latestMix = mixes[0] ?? null;

  // Badges are earned from real numbers, never handed out.
  const cassettes = shelf.filter((s) => s.format === "Cassette").length;
  const spinMilestone = [1000, 500, 250, 100].find((n) => listensLogged >= n);
  const badges: { t: string; tone: "accent" | "hot" | "note" | "ink" }[] = [];
  if (spinMilestone) badges.push({ t: `${spinMilestone} spins`, tone: "accent" });
  if (recordsOwned >= 100) badges.push({ t: "Crate digger", tone: "hot" });
  if (cassettes >= 3) badges.push({ t: "Tape head", tone: "note" });
  if (mixes.length >= 1) badges.push({ t: "Mix maker", tone: "note" });
  badges.push({ t: `Est. ${user.createdAt.getFullYear()}`, tone: "ink" });

  const skinVars = skinToVars(getSkin(user.skin)) as React.CSSProperties;
  const setup = user.audioSetup;
  const hasSetup = !!(setup?.turntable || setup?.preamp || setup?.speakers);

  return (
    // The owner's skin dresses the profile body only; the nav keeps the viewer's own skin (decision D7).
    <div className="zp-root" style={skinVars}>
      <div className="zp-page">

        {/* ── Identity + Now spinning ───────────────────── */}
        <div className="zp-top">
          <section className="ms-box zp-id" aria-label={`${user.username}'s profile`}>
            <div className="zp-id-art">
              {user.avatarUrl ? (
                <Image src={user.avatarUrl} alt="" fill sizes="320px" className="object-cover" unoptimized />
              ) : (
                <span className="zp-disc" aria-hidden="true"><span>{user.username[0].toUpperCase()}</span></span>
              )}
            </div>
            <div className="zp-id-body">
              <h1 className="zp-name">{user.username}</h1>
              {user.bio && <p className="zp-status"><b>status:</b> {user.bio}</p>}
              <ul className="zp-badges" aria-label="Badges">
                {badges.map((b) => <li key={b.t} className={`zp-badge ${b.tone}`}>{b.t}</li>)}
              </ul>
              <div className="ms-contact zp-contact">
                {isOwnProfile ? (
                  <>
                    <Link href="/settings" className="ms-cbtn">Edit</Link>
                    <Link href={`/${username}/analytics`} className="ms-cbtn fill">Record Room</Link>
                  </>
                ) : (
                  <>
                    <FollowButton targetUserId={user.id} initialIsFollowing={!!isFollowing} />
                    <MessageButton username={user.username} />
                  </>
                )}
              </div>
            </div>
            <ProfileShareLink url={`${SITE_URL}/${user.username}`} label={`${SITE_HOST}/${user.username}`} username={user.username} />
          </section>

          <div className="zp-top-right">
            <dl className="ms-box zp-stats">
              <div><dt>Records</dt><dd>{recordsOwned.toLocaleString()}</dd></div>
              <div><dt><Link href={`/${username}/logs`}>Spins</Link></dt><dd>{listensLogged.toLocaleString()}</dd></div>
              <div><dt>Hours</dt><dd>{hoursListened.toLocaleString()}</dd></div>
              <div><dt><Link href={`/${username}/followers`}>Fans</Link></dt><dd>{user._count.followers.toLocaleString()}</dd></div>
            </dl>

            <NowSpinningBox
              album={nsAlbum}
              startedAt={nsStartedAt?.toISOString() ?? null}
              lengthMs={nsLengthMs}
              serverNow={requestTime()}
              last5={last5}
              emptyText={isOwnProfile ? "Nothing on the platter yet. Drop the needle and it shows up here." : `${user.username} hasn't spun anything yet.`}
              emptySlot={isOwnProfile ? <QuickLogWidget /> : undefined}
            />
          </div>
        </div>

        {/* ── Top 5, liner notes, mixes + wantlist | sidebar ── */}
        <div className="zp-mid">
          <div className="zp-stack">
            <section className="ms-box">
              <div className="ms-bar"><span>Top {featured.length > 0 ? featured.length : 5} records</span></div>
              {featured.length > 0 ? (
                <TopFiveGrid
                  items={featured.map((c) => ({
                    id: c.id,
                    album: { discogsId: c.album.discogsId, title: c.album.title, artist: c.album.artist, coverUrl: c.album.coverUrl },
                  }))}
                  isOwnProfile={isOwnProfile}
                />
              ) : (
                <div className="ms-pad"><FeaturedGrid items={[]} isOwnProfile={isOwnProfile} /></div>
              )}
            </section>

            {(latestEntry || isOwnProfile) && (
              <section className="ms-box">
                <div className="ms-bar"><span>Liner notes · latest entry</span></div>
                {latestEntry ? (
                  <div className="ms-pad zp-entry">
                    <h2><Link href={`/album/${encodeURIComponent(latestEntry.album.discogsId)}`}>{latestEntry.album.title}</Link> <span>· {latestEntry.album.artist}</span></h2>
                    <p>{latestEntry.review!.length > 320 ? `${latestEntry.review!.slice(0, 320).trimEnd()}…` : latestEntry.review}</p>
                    <Link href={`/${username}/logs`} className="zp-link">Read the whole entry</Link>
                  </div>
                ) : (
                  <div className="ms-pad zp-empty"><p>Write a few lines next time you log a spin. Your latest entry shows up here, liner-notes style.</p></div>
                )}
              </section>
            )}

            <div className="zp-pair">
              <section className="ms-box zp-card">
                <div className="ms-bar"><span>Mixes · {mixes.length}</span>{mixes.length > 0 && <Link href={`/${username}/mixes`} className="cta">All mixes</Link>}</div>
                {latestMix ? (
                  <Link href={`/${username}/mixes/${latestMix.id}`} className="zp-card-body">
                    <span className="zp-card-art zp-collage" aria-hidden="true">
                      {latestMix.coverUrl ? (
                        <Image src={latestMix.coverUrl} alt="" fill sizes="120px" className="object-cover" unoptimized />
                      ) : (
                        [0, 1, 2, 3].map((i) => {
                          const cover = latestMix.items[i]?.album.coverUrl;
                          return <span key={i}>{cover ? <Image src={cover} alt="" fill sizes="60px" className="object-cover" unoptimized /> : null}</span>;
                        })
                      )}
                    </span>
                    <span className="zp-card-text">
                      <b>{latestMix.title}</b>
                      <span>{latestMix._count.items} {latestMix._count.items === 1 ? "record" : "records"} · made {latestMix.createdAt.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" })}</span>
                      <span className="zp-link">Open the mix</span>
                    </span>
                  </Link>
                ) : (
                  <div className="ms-pad zp-empty"><p>{isOwnProfile ? "Pull five or more records off your shelves and give them a running order." : "No mixes yet."}</p></div>
                )}
                {isOwnProfile && <div className="zp-card-foot"><NewMixButton username={user.username} /></div>}
              </section>

              <section className="ms-box zp-card">
                <div className="ms-bar"><span>Wantlist · {user.wantlist.length}</span>{user.wantlist.length > 0 && <Link href={`/${username}/wantlist`} className="cta">See all</Link>}</div>
                {wanted ? (
                  <div className="zp-card-body">
                    <Link href={`/album/${encodeURIComponent(wanted.album.discogsId)}`} className="zp-card-art" aria-label={`${wanted.album.title} by ${wanted.album.artist}`}>
                      {wanted.album.coverUrl ? <Image src={wanted.album.coverUrl} alt="" fill sizes="120px" className="object-cover" unoptimized /> : <span className="zp-noart" aria-hidden="true" />}
                    </Link>
                    <span className="zp-card-text">
                      <b><Link href={`/album/${encodeURIComponent(wanted.album.discogsId)}`}>{wanted.album.title}</Link></b>
                      <span>{wanted.album.artist}</span>
                      {wantedOwners > 0 && (
                        <span>{wantedOwners} {wantedOwners === 1 ? "fan here owns" : "fans here own"} it. <Link href={`/album/${encodeURIComponent(wanted.album.discogsId)}`} className="zp-link">See who</Link></span>
                      )}
                    </span>
                  </div>
                ) : (
                  <div className="ms-pad zp-empty"><p>{isOwnProfile ? "Hunting for something? Add it and fans who own it can find you." : "Nothing on the wantlist yet."}</p></div>
                )}
                {isOwnProfile && <div className="zp-card-foot"><Link href="/search" className="ms-btn zp-wide">+ Add to wantlist</Link></div>}
              </section>
            </div>
          </div>

          <aside className="zp-stack">
            {(crateMates.length > 0 || isOwnProfile) && (
              <section className="ms-box">
                <div className="ms-bar hot"><span>Top 8 crate mates</span>{user._count.following > 8 && <Link href={`/${username}/following`} className="cta">All {user._count.following}</Link>}</div>
                {crateMates.length > 0 ? (
                  <ul className="zp-top8">
                    {crateMates.map(({ following: f }) => (
                      <li key={f.username}>
                        <Link href={`/${f.username}`}>
                          <span className="zp-av">
                            {f.avatarUrl ? <Image src={f.avatarUrl} alt="" fill sizes="56px" className="object-cover" unoptimized /> : f.username[0].toUpperCase()}
                          </span>
                          <span className="zp-av-name">{f.username}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="ms-pad zp-empty"><p>Listen to a few fans from <Link href="/activity" className="zp-link">Social</Link> and your first eight show up here.</p></div>
                )}
              </section>
            )}

            {(hasSetup || isOwnProfile) && (
              <section className="ms-box">
                <div className="ms-bar"><span>The setup</span></div>
                {isOwnProfile ? (
                  <div className="ms-pad"><AudioSetupEditor initial={setup} /></div>
                ) : (
                  <dl className="zp-setup">
                    {setup?.turntable && <><dt>Deck</dt><dd>{setup.turntable}</dd></>}
                    {setup?.preamp && <><dt>Amp</dt><dd>{setup.preamp}</dd></>}
                    {setup?.speakers && <><dt>Speakers</dt><dd>{setup.speakers}</dd></>}
                  </dl>
                )}
              </section>
            )}
            {guestbook && (
              <Guestbook
                username={user.username}
                total={guestbook[1]}
                serverNow={requestTime()}
                mode={isOwnProfile ? "owner" : currentUser ? "signer" : "visitor"}
                notes={guestbook[0].map((g) => ({
                  id: g.id,
                  body: g.body,
                  createdAt: g.createdAt.toISOString(),
                  author: g.author.username,
                  canDelete: isOwnProfile || g.authorId === currentUser?.id,
                }))}
              />
            )}
          </aside>
        </div>

        {/* ── The whole collection ───────────────────────── */}
        <ProfileCollection items={shelf} isOwnProfile={isOwnProfile} username={user.username} />
      </div>
    </div>
  );
}
