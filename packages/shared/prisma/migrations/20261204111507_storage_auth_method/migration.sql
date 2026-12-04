-- CreateEnum
CREATE TYPE "StorageAuthMethod" AS ENUM ('KEYS', 'DEFAULT', 'INSTANCE', 'CONTAINER');

-- AlterTable
ALTER TABLE "StorageSettings" ADD COLUMN     "authMethod" "StorageAuthMethod" NOT NULL DEFAULT 'KEYS',
ALTER COLUMN "secretAccessKeyEnc" DROP NOT NULL;
