-- AlterTable
ALTER TABLE "EtaSettings" ADD COLUMN "industry" TEXT NOT NULL DEFAULT 'chemicals';

-- AlterTable
ALTER TABLE "Item" ADD COLUMN "brand" TEXT;
ALTER TABLE "Item" ADD COLUMN "modelNo" TEXT;
ALTER TABLE "Item" ADD COLUMN "specs" TEXT;
