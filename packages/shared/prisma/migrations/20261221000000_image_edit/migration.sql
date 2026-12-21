-- An image edited in a page: the image it was drawn on and what was drawn.
ALTER TABLE "FileObject" ADD COLUMN "editSourceId" TEXT;
ALTER TABLE "FileObject" ADD COLUMN "editEnc" BYTEA;
