-- CreateTable
CREATE TABLE "CompanyCopy" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "industry" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'online',
    "slug" TEXT,
    "databaseName" TEXT,
    "vercelProjectId" TEXT,
    "url" TEXT,
    "adminEmail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CompanyCopy_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CompanyCopy_slug_key" ON "CompanyCopy"("slug");
