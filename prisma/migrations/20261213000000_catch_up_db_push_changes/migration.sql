-- Catch-up for changes that reached production through `prisma db push`
-- without a migration (Message, CommentSpin, and a few columns). Without this,
-- `prisma migrate deploy` can't build a fresh database: the next migration
-- indexes "Message", which no migration created.
--
-- Every statement is IF NOT EXISTS (or checks first), so on production, where
-- all of this already exists, it changes nothing.

ALTER TABLE "Album" ADD COLUMN IF NOT EXISTS "catalogNumber" TEXT;
ALTER TABLE "Album" ADD COLUMN IF NOT EXISTS "formats" JSONB;
ALTER TABLE "Album" ADD COLUMN IF NOT EXISTS "genreTags" JSONB;
ALTER TABLE "Album" ADD COLUMN IF NOT EXISTS "isInCatalog" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Album" ADD COLUMN IF NOT EXISTS "spotifyId" TEXT;
ALTER TABLE "Album" ADD COLUMN IF NOT EXISTS "visibility" TEXT NOT NULL DEFAULT 'hidden';

ALTER TABLE "AlbumComment" ADD COLUMN IF NOT EXISTS "deleted" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "AlbumComment" ADD COLUMN IF NOT EXISTS "parentId" TEXT;
ALTER TABLE "AlbumComment" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE "Notification" ADD COLUMN IF NOT EXISTS "url" TEXT;

ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "isPremium" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "premiumSince" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "spotifyLastSyncedAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "stripeCustomerId" TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "stripeSubId" TEXT;

CREATE TABLE IF NOT EXISTS "Message" (
    "id" TEXT NOT NULL,
    "fromId" TEXT NOT NULL,
    "toId" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "read" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Message_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "CommentSpin" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "commentId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CommentSpin_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "CommentSpin_userId_commentId_key" ON "CommentSpin"("userId", "commentId");
CREATE UNIQUE INDEX IF NOT EXISTS "User_stripeCustomerId_key" ON "User"("stripeCustomerId");
CREATE UNIQUE INDEX IF NOT EXISTS "User_stripeSubId_key" ON "User"("stripeSubId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Message_fromId_fkey') THEN
    ALTER TABLE "Message" ADD CONSTRAINT "Message_fromId_fkey" FOREIGN KEY ("fromId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Message_toId_fkey') THEN
    ALTER TABLE "Message" ADD CONSTRAINT "Message_toId_fkey" FOREIGN KEY ("toId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AlbumComment_parentId_fkey') THEN
    ALTER TABLE "AlbumComment" ADD CONSTRAINT "AlbumComment_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "AlbumComment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CommentSpin_commentId_fkey') THEN
    ALTER TABLE "CommentSpin" ADD CONSTRAINT "CommentSpin_commentId_fkey" FOREIGN KEY ("commentId") REFERENCES "AlbumComment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CommentSpin_userId_fkey') THEN
    ALTER TABLE "CommentSpin" ADD CONSTRAINT "CommentSpin_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

ALTER TABLE "Album" ALTER COLUMN "genres" DROP DEFAULT;
