-- CreateIndex
CREATE INDEX "Message_toId_read_idx" ON "Message"("toId", "read");

-- CreateIndex
CREATE INDEX "Message_fromId_toId_createdAt_idx" ON "Message"("fromId", "toId", "createdAt");

-- CreateIndex
CREATE INDEX "Notification_userId_read_createdAt_idx" ON "Notification"("userId", "read", "createdAt");

-- CreateIndex
CREATE INDEX "Spin_logId_idx" ON "Spin"("logId");

-- CreateIndex
CREATE INDEX "Collection_albumId_idx" ON "Collection"("albumId");

-- CreateIndex
CREATE INDEX "ListeningLog_userId_playedAt_idx" ON "ListeningLog"("userId", "playedAt");

-- CreateIndex
CREATE INDEX "ListeningLog_albumId_playedAt_idx" ON "ListeningLog"("albumId", "playedAt");

-- CreateIndex
CREATE INDEX "ListeningLog_playedAt_idx" ON "ListeningLog"("playedAt");

-- CreateIndex
CREATE INDEX "Wantlist_albumId_idx" ON "Wantlist"("albumId");

-- CreateIndex
CREATE INDEX "Follow_followingId_idx" ON "Follow"("followingId");

-- CreateIndex
CREATE INDEX "Mix_userId_idx" ON "Mix"("userId");

-- CreateIndex
CREATE INDEX "MixItem_albumId_idx" ON "MixItem"("albumId");

-- CreateIndex
CREATE INDEX "AlbumComment_albumId_createdAt_idx" ON "AlbumComment"("albumId", "createdAt");

