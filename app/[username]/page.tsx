import { cache } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { auth } from "@clerk/nextjs/server";
import AudioSetupEditor from "@/components/AudioSetupEditor";
import FeaturedGrid from "@/components/FeaturedGrid";
import TopFiveList from "@/components/TopFiveList";
import ProfileSkinSwitch from "@/components/ProfileSkinSwitch";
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
import { profileSkin } from "@/lib/profileSkins";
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
  const wants = user.wantlist.slice(0, 3);

  const [
    totalMsResult, listensLogged, spinCounts, pressings, logFormats, crateMates, latestEntry, isFollowing, wantedOwners, guestbook, skinRow,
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
    // How many other fans own each of the first few wants
    wants.length
      ? prisma.collection.groupBy({ by: ["albumId"], where: { albumId: { in: wants.map((w) => w.albumId) }, userId: { not: user.id } }, _count: { albumId: true } })
      : Promise.resolve([]),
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
    // Read on its own so the page still loads if the profileSkin migration hasn't run yet
    prisma.user.findUnique({ where: { id: user.id }, select: { profileSkin: true } }).catch(() => null),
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
  const ownersByAlbum = new Map(wantedOwners.map((w) => [w.albumId, w._count.albumId]));

  // Badges are earned from real numbers, never handed out.
  const cassettes = shelf.filter((s) => s.format === "Cassette").length;
  const spinMilestone = [1000, 500, 250, 100].find((n) => listensLogged >= n);
  const badges: string[] = [];
  if (spinMilestone) badges.push(`${spinMilestone} spins`);
  if (recordsOwned >= 100) badges.push("Crate digger");
  if (cassettes >= 3) badges.push("Tape head");
  if (mixes.length >= 1) badges.push("Mix maker");
  badges.push(`Est. ${user.createdAt.getFullYear()}`);

  const skin = profileSkin(skinRow?.profileSkin);
  const setup = user.audioSetup;
  const hasSetup = !!(setup?.turntable || setup?.preamp || setup?.speakers);

  const albumHref = (id: string) => `/album/${encodeURIComponent(id)}`;

  return (
    // The owner's profile skin dresses the profile body only; the nav keeps the viewer's own look (decision D7).
    <div className="zp-root" data-skin={skin}>
      <div className="zp-page">
        <div className="zp-bar">
          <ProfileSkinSwitch initial={skin} isOwner={isOwnProfile} />
        </div>

        <div className="zp-cols">
          {/* ── Left: who they are ─────────────────────── */}
          <aside className="zp-side">
            <section className="zp-box zp-id" aria-label={`${user.username}'s profile`}>
              <h1 className="zp-tab zp-name">{user.username}</h1>
              <div className="zp-pad">
                <div className="zp-avatar">
                  {user.avatarUrl ? (
                    <Image src={user.avatarUrl} alt="" fill sizes="270px" className="object-cover" unoptimized />
                  ) : (
                    <span className="zp-disc" aria-hidden="true"><span>{user.username[0].toUpperCase()}</span></span>
                  )}
                </div>
                {user.bio && <p className="zp-status"><b>Status:</b> {user.bio}</p>}
                <ul className="zp-meta">
                  <li><b>Fan since</b> {user.createdAt.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" })}</li>
                  <li><b>Listening to</b> <Link href={`/${username}/following`}>{user._count.following.toLocaleString()}</Link></li>
                  <li><b>Fans</b> <Link href={`/${username}/followers`}>{user._count.followers.toLocaleString()}</Link></li>
                </ul>
                <ul className="zp-badges" aria-label="Badges">
                  {badges.map((b) => <li key={b} className="zp-badge">{b}</li>)}
                </ul>
                <div className="zp-row">
                  {isOwnProfile ? (
                    <>
                      <Link href="/settings" className="zp-btn">Edit profile</Link>
                      <Link href={`/${username}/analytics`} className="zp-btn primary">Record Room</Link>
                    </>
                  ) : (
                    <>
                      <FollowButton targetUserId={user.id} initialIsFollowing={!!isFollowing} className="zp-btn" />
                      <MessageButton username={user.username} className="zp-btn" />
                    </>
                  )}
                </div>
              </div>
              <ProfileShareLink url={`${SITE_URL}/${user.username}`} label={`${SITE_HOST}/${user.username}`} username={user.username} />
            </section>

            {(crateMates.length > 0 || isOwnProfile) && (
              <section className="zp-box">
                <h2 className="zp-tab">Top 8 crate mates {user._count.following > 8 && <Link href={`/${username}/following`} className="zp-more">view all</Link>}</h2>
                {crateMates.length > 0 ? (
                  <ul className="zp-pad zp-top8">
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
                  <div className="zp-pad zp-empty"><p>Listen to a few fans from <Link href="/activity" className="zp-link">Social</Link> and your first eight show up here.</p></div>
                )}
              </section>
            )}

            {(hasSetup || isOwnProfile) && (
              <section className="zp-box">
                <h2 className="zp-tab">The setup</h2>
                <div className="zp-pad">
                  {isOwnProfile ? (
                    <AudioSetupEditor initial={setup} />
                  ) : (
                    <ul className="zp-meta">
                      {setup?.turntable && <li><b>Turntable</b> {setup.turntable}</li>}
                      {setup?.preamp && <li><b>Amp</b> {setup.preamp}</li>}
                      {setup?.speakers && <li><b>Speakers</b> {setup.speakers}</li>}
                    </ul>
                  )}
                </div>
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

          {/* ── Right: the music ───────────────────────── */}
          <div className="zp-main">
            <dl className="zp-stats">
              <div><dd>{recordsOwned.toLocaleString()}</dd><dt>Records</dt></div>
              <div><dd>{listensLogged.toLocaleString()}</dd><dt><Link href={`/${username}/logs`}>Spins</Link></dt></div>
              <div><dd>{hoursListened.toLocaleString()}</dd><dt>Hours</dt></div>
              <div><dd>{user._count.followers.toLocaleString()}</dd><dt><Link href={`/${username}/followers`}>Fans</Link></dt></div>
            </dl>

            <NowSpinningBox
              album={nsAlbum}
              startedAt={nsStartedAt?.toISOString() ?? null}
              lengthMs={nsLengthMs}
              serverNow={requestTime()}
              last5={last5}
              allSpinsHref={`/${username}/logs`}
              totalSpins={listensLogged}
              emptyText={isOwnProfile ? "Nothing on the platter yet. Drop the needle and it shows up here." : `${user.username} hasn't spun anything yet.`}
              emptySlot={isOwnProfile ? <QuickLogWidget /> : undefined}
            />

            <div className="zp-pair">
              <section className="zp-box">
                <h2 className="zp-tab">Top 5 of all time</h2>
                <div className="zp-pad">
                  {featured.length > 0 ? (
                    <TopFiveList
                      items={featured.map((c) => ({ id: c.id, album: { discogsId: c.album.discogsId, title: c.album.title, artist: c.album.artist, coverUrl: c.album.coverUrl } }))}
                      isOwnProfile={isOwnProfile}
                    />
                  ) : (
                    <FeaturedGrid items={[]} isOwnProfile={isOwnProfile} />
                  )}
                </div>
              </section>

              {(latestEntry || isOwnProfile) && (
                <section className="zp-box">
                  <h2 className="zp-tab">Liner notes</h2>
                  {latestEntry ? (
                    <div className="zp-pad zp-entry">
                      <h3><Link href={albumHref(latestEntry.album.discogsId)}>{latestEntry.album.title}</Link> <span>{latestEntry.album.artist}</span></h3>
                      <p>{latestEntry.review!.length > 320 ? `${latestEntry.review!.slice(0, 320).trimEnd()}…` : latestEntry.review}</p>
                      <Link href={`/${username}/logs`} className="zp-link">Read the whole entry</Link>
                    </div>
                  ) : (
                    <div className="zp-pad zp-empty"><p>Write a few lines next time you log a spin. Your latest entry shows up here, liner-notes style.</p></div>
                  )}
                </section>
              )}
            </div>

            <div className="zp-pair">
              <section className="zp-box">
                <h2 className="zp-tab">Mixes {mixes.length > 0 && <Link href={`/${username}/mixes`} className="zp-more">all {mixes.length}</Link>}</h2>
                <div className="zp-pad">
                  {mixes.length > 0 ? (
                    <ul className="zp-list">
                      {mixes.slice(0, 3).map((m) => (
                        <li key={m.id}>
                          <Link href={`/${username}/mixes/${m.id}`}>{m.title}</Link>
                          <span className="zp-sub">{m._count.items} {m._count.items === 1 ? "record" : "records"}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <div className="zp-empty"><p>{isOwnProfile ? "Pull five or more records off your shelves and give them a running order." : "No mixes yet."}</p></div>
                  )}
                  {isOwnProfile && <div className="zp-foot"><NewMixButton username={user.username} /></div>}
                </div>
              </section>

              <section className="zp-box">
                <h2 className="zp-tab">Wantlist <span className="zp-count">({user.wantlist.length})</span> {user.wantlist.length > 3 && <Link href={`/${username}/wantlist`} className="zp-more">see all</Link>}</h2>
                <div className="zp-pad">
                  {wants.length > 0 ? (
                    <ul className="zp-list">
                      {wants.map((w) => {
                        const owners = ownersByAlbum.get(w.albumId) ?? 0;
                        return (
                          <li key={w.id}>
                            <span className="zp-list-main">
                              <Link href={albumHref(w.album.discogsId)}>{w.album.title}</Link>
                              <span className="zp-sub">{w.album.artist}</span>
                            </span>
                            {owners > 0 && <Link href={albumHref(w.album.discogsId)} className="zp-sticker-sm">{owners} here own it</Link>}
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <div className="zp-empty"><p>{isOwnProfile ? "Hunting for something? Add it and fans who own it can find you." : "Nothing on the wantlist yet."}</p></div>
                  )}
                  {isOwnProfile && <div className="zp-foot"><Link href="/search" className="zp-btn zp-wide">+ Add to wantlist</Link></div>}
                </div>
              </section>
            </div>
          </div>
        </div>

        {/* ── The whole collection ───────────────────────── */}
        <ProfileCollection items={shelf} isOwnProfile={isOwnProfile} username={user.username} />
      </div>
    </div>
  );
}
