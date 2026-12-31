-- CreateTable
CREATE TABLE "CompanyCopy" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "name" TEXT NOT NULL,
    "industry" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'online',
    "slug" TEXT,
    "databaseName" TEXT,
    "vercelProjectId" TEXT,
    "url" TEXT,
    "adminEmail" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateIndex
CREATE UNIQUE INDEX "CompanyCopy_slug_key" ON "CompanyCopy"("slug");
