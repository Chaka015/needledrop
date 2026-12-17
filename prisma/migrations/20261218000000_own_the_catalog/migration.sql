-- AlterTable
ALTER TABLE "Album" ADD COLUMN     "catalogFetchedAt" TIMESTAMP(3),
ADD COLUMN     "coverSource" TEXT,
ADD COLUMN     "coverThumbUrl" TEXT,
ADD COLUMN     "coverCopyUrl" TEXT,
ADD COLUMN     "discogsGenres" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "discogsStyles" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "mbGenres" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "tracklist" JSONB,
ADD COLUMN     "tracklistSource" TEXT;

-- CreateTable
CREATE TABLE "Pressing" (
    "id" TEXT NOT NULL,
    "albumId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "discogsReleaseId" TEXT,
    "mbReleaseId" TEXT,
    "title" TEXT,
    "label" TEXT,
    "catalogNumber" TEXT,
    "country" TEXT,
    "year" INTEGER,
    "format" TEXT,
    "barcode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Pressing_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Pressing_discogsReleaseId_key" ON "Pressing"("discogsReleaseId");

-- CreateIndex
CREATE UNIQUE INDEX "Pressing_mbReleaseId_key" ON "Pressing"("mbReleaseId");

-- CreateIndex
CREATE INDEX "Pressing_albumId_idx" ON "Pressing"("albumId");

-- CreateIndex
CREATE INDEX "Pressing_barcode_idx" ON "Pressing"("barcode");

-- CreateIndex
CREATE INDEX "Album_catalogFetchedAt_idx" ON "Album"("catalogFetchedAt");

-- AddForeignKey
ALTER TABLE "Pressing" ADD CONSTRAINT "Pressing_albumId_fkey" FOREIGN KEY ("albumId") REFERENCES "Album"("id") ON DELETE CASCADE ON UPDATE CASCADE;

