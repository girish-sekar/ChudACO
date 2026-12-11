ALTER TABLE "AcoRetailerLogin"
ADD COLUMN "region" TEXT NOT NULL DEFAULT 'USA',
ADD COLUMN "accountType" TEXT NOT NULL DEFAULT 'personal',
ADD COLUMN "encryptedAuthenticatorKey" TEXT,
ADD COLUMN "authenticatorKeyIv" TEXT,
ADD COLUMN "encryptedCvv" TEXT,
ADD COLUMN "cvvIv" TEXT;

INSERT INTO "Retailer" ("id", "name", "isActive", "sortOrder", "createdAt", "updatedAt")
VALUES ('ret_amazon', 'Amazon', true, 8, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("name") DO NOTHING;
