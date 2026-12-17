import type { Metadata, Viewport } from "next";
import { Anton, Archivo, Archivo_Black } from "next/font/google";
import "./globals.css";
import { ClerkProvider } from "@clerk/nextjs";
import { auth } from "@clerk/nextjs/server";
import { prisma } from "@/lib/prisma";
import { isOnAir, onAirCutoff } from "@/lib/nowSpinning";
import Navbar from "@/components/Navbar";
import SpotifyAutoSync from "@/components/SpotifyAutoSync";
import { SPOTIFY_ENABLED } from "@/lib/features";
import RegisterSW from "@/components/RegisterSW";
import OnboardingGate from "@/components/OnboardingGate";
import { isPlaceholderUsername } from "@/lib/usernames";
import { SITE_URL } from "@/lib/site";
import { getSkin, skinToVars } from "@/lib/skins";

// Record-shop remix type, site-wide: Anton for big type and numbers, Archivo
// Black for tabs, labels and buttons, Archivo for body. globals.css points the
// older --font-nd-sans/serif/mono names at these.
const anton = Anton({ variable: "--font-nd-display", subsets: ["latin"], weight: "400", display: "swap" });
const archivoBlack = Archivo_Black({ variable: "--font-nd-heavy", subsets: ["latin"], weight: "400", display: "swap" });
const archivo = Archivo({ variable: "--font-nd-body", subsets: ["latin"], weight: ["400", "500", "700", "800"], display: "swap" });

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: "NeedleDrop", template: "%s · NeedleDrop" },
  description: "The social network for record collectors",
  openGraph: { siteName: "NeedleDrop", type: "website" },
  twitter: { card: "summary_large_image" },
  appleWebApp: { capable: true, title: "NeedleDrop", statusBarStyle: "default" },
  icons: { apple: "/icons/apple-touch-icon.png" },
};

export const viewport: Viewport = {
  themeColor: "#ff5a1f",
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const { userId: clerkId } = await auth();

  let username: string | null = null;
  let avatarUrl: string | null = null;
  let nowSpinning: { title: string; artist: string } | null = null;
  let nowSpinningActive = false;
  let userSkin: string | null = null;
  let shouldSpotifySync = false;
  let spotifyConnected = false;
  let needsOnboarding = false;

  if (clerkId) {
    const user = await prisma.user.findUnique({
      where: { clerkId },
      select: {
        username: true,
        avatarUrl: true,
        nowSpinning: true,
        nowSpinningAt: true,
        skin: true,
        spotifyConnected: true,
        spotifyLastSyncedAt: true,
      },
    });

    needsOnboarding = !user || isPlaceholderUsername(user.username, clerkId);

    if (user) {
      username = user.username;
      avatarUrl = user.avatarUrl ?? null;
      userSkin = user.skin ?? null;

      if (SPOTIFY_ENABLED && user.spotifyConnected) {
        spotifyConnected = true;
        const fifteenMinAgo = new Date(Date.now() - 15 * 60 * 1000);
        shouldSpotifySync = !user.spotifyLastSyncedAt || user.spotifyLastSyncedAt < fifteenMinAgo;
      }

      if (user.nowSpinning) {
        // On air for the album's running time (lib/nowSpinning)
        if (user.nowSpinningAt && user.nowSpinningAt >= onAirCutoff()) {
          const spinningAlbum = await prisma.album.findUnique({
            where: { id: user.nowSpinning },
            select: { title: true, artist: true, durationMs: true },
          });
          if (spinningAlbum && isOnAir(user.nowSpinningAt, spinningAlbum)) {
            nowSpinningActive = true;
            nowSpinning = { title: spinningAlbum.title, artist: spinningAlbum.artist };
          }
        }
      }
    }
  }

  const globalSkinVars = skinToVars(getSkin(userSkin)) as React.CSSProperties;

  return (
    <ClerkProvider>
      <html
        lang="en"
        className={`${anton.variable} ${archivoBlack.variable} ${archivo.variable} h-full`}
        style={globalSkinVars}
      >
        <body className="min-h-full flex flex-col">
          <Navbar
            username={username}
            avatarUrl={avatarUrl}
            nowSpinning={nowSpinning}
            spotifyConnected={spotifyConnected}
          />
          {SPOTIFY_ENABLED && (
            <SpotifyAutoSync shouldSync={shouldSpotifySync} spotifyConnected={spotifyConnected} />
          )}
          <RegisterSW />
          <OnboardingGate needsOnboarding={needsOnboarding} />
          {children}
        </body>
      </html>
    </ClerkProvider>
  );
}
