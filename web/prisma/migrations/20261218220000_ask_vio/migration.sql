-- AlterTable
ALTER TABLE "User" ADD COLUMN     "askVio" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "VioConversation" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "userName" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VioConversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VioMessage" (
    "id" SERIAL NOT NULL,
    "conversationId" INTEGER NOT NULL,
    "author" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "tools" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VioMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VioUsage" (
    "id" SERIAL NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" INTEGER,
    "kind" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "inputTokens" INTEGER NOT NULL,
    "outputTokens" INTEGER NOT NULL,
    "cacheReadTokens" INTEGER NOT NULL DEFAULT 0,
    "cacheWriteTokens" INTEGER NOT NULL DEFAULT 0,
    "costUsd" DECIMAL(10,5) NOT NULL,

    CONSTRAINT "VioUsage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VioBriefing" (
    "id" SERIAL NOT NULL,
    "day" DATE NOT NULL,
    "role" TEXT NOT NULL,
    "lang" TEXT NOT NULL,
    "items" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VioBriefing_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "VioConversation_userId_updatedAt_idx" ON "VioConversation"("userId", "updatedAt");

-- CreateIndex
CREATE INDEX "VioMessage_conversationId_idx" ON "VioMessage"("conversationId");

-- CreateIndex
CREATE INDEX "VioUsage_at_idx" ON "VioUsage"("at");

-- CreateIndex
CREATE UNIQUE INDEX "VioBriefing_day_role_lang_key" ON "VioBriefing"("day", "role", "lang");

-- AddForeignKey
ALTER TABLE "VioMessage" ADD CONSTRAINT "VioMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "VioConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

