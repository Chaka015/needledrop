import { clerkMiddleware } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { SPOTIFY_ENABLED } from "@/lib/features";

// While Spotify is switched off, its API routes don't exist as far as the
// outside world is concerned. Flip NEXT_PUBLIC_SPOTIFY_ENABLED to bring them back.
const SPOTIFY_ROUTES = /^\/api\/(spotify|auth\/spotify)(\/|$)/;

export default clerkMiddleware((_auth, req) => {
  if (!SPOTIFY_ENABLED && SPOTIFY_ROUTES.test(req.nextUrl.pathname)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
});

export const config = {
  matcher: [
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
  ],
};
