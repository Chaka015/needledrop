-- New albums always get an empty genre list (production may have lost this
-- default through db push; setting it again is harmless).
ALTER TABLE "Album" ALTER COLUMN "genres" SET DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "Album" ADD COLUMN     "discogsMasterId" TEXT,
ADD COLUMN     "discogsReleaseId" TEXT,
ADD COLUMN     "mbReleaseGroupId" TEXT,
ADD COLUMN     "mbReleaseId" TEXT;

-- CreateTable
CREATE TABLE "BarcodeLookup" (
    "code" TEXT NOT NULL,
    "results" JSONB NOT NULL,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BarcodeLookup_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "AlbumRedirect" (
    "discogsId" TEXT NOT NULL,
    "albumId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AlbumRedirect_pkey" PRIMARY KEY ("discogsId")
);

-- CreateIndex
CREATE UNIQUE INDEX "Album_discogsMasterId_key" ON "Album"("discogsMasterId");

-- CreateIndex
CREATE UNIQUE INDEX "Album_mbReleaseGroupId_key" ON "Album"("mbReleaseGroupId");

-- CreateIndex
CREATE INDEX "Album_discogsReleaseId_idx" ON "Album"("discogsReleaseId");

-- CreateIndex
CREATE INDEX "Album_mbReleaseId_idx" ON "Album"("mbReleaseId");


-- Existing albums get these IDs filled in by scripts/merge-duplicate-albums.ts:
-- a numeric slug can be a Discogs master or release (the ID ranges overlap) and
-- an "mb:" slug can be a release or a release group, so each is checked first.
