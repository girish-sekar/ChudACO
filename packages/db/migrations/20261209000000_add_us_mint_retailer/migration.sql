INSERT INTO "Retailer" ("id", "name", "isActive", "sortOrder", "createdAt", "updatedAt")
VALUES ('ret_us_mint', 'US Mint', true, 10, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("name") DO NOTHING;
