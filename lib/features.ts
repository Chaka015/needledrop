// Feature switches. Flip these with environment variables in Vercel
// (Settings > Environment Variables), then redeploy.

/**
 * Spotify integration (now-playing sync, recently played, Spotify search).
 *
 * Hidden by default: NeedleDrop can't connect Apple Music or other services
 * yet, so it shouldn't favour one streaming platform. All the Spotify code,
 * API routes and database fields stay in place. Set
 * NEXT_PUBLIC_SPOTIFY_ENABLED=true to bring it back.
 */
export const SPOTIFY_ENABLED = process.env.NEXT_PUBLIC_SPOTIFY_ENABLED === "true";
