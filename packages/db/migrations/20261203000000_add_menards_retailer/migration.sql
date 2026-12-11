INSERT INTO "Retailer" ("id", "name", "isActive", "sortOrder", "createdAt", "updatedAt")
VALUES ('ret_menards', 'Menards', true, 9, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("name") DO NOTHING;
