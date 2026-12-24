ALTER TABLE "Session" ADD COLUMN "workspace" TEXT;
CREATE INDEX "Session_userId_workspace_createdAt_id_idx" ON "Session"("userId", "workspace", "createdAt" DESC, "id" DESC);
