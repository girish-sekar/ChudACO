import assert from "node:assert/strict";
import { test } from "node:test";
import ExcelJS from "exceljs";
import {
  buildAcoBatchProfiles,
  parseAcoBatchWorkbook,
  validateAcoBatchLinks,
} from "./aco-batch-workbook";

async function sampleWorkbook(shippingId = "SHIP-01") {
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet("IMAP Info").addRows([
    ["imap_id", "email", "email_provider", "imap_host", "imap_port", "imap_security", "imap_password"],
    ["IMAP-01", "mail@example.com", "Gmail", "imap.example.com", "993", "SSL/TLS", "mail-secret"],
  ]);
  workbook.addWorksheet("Retailer Accounts").addRows([
    ["account_id", "profile_name", "account_label", "retailer", "retailer_login_email", "retailer_login_password", "imap_id", "shipping_id", "billing_id", "card_group_id"],
    ["ACC-01", "Profile One", "Account One", "Target", "one@example.com", "retail-secret", "IMAP-01", shippingId, "BILL-01", "CARD-A"],
    ["ACC-02", "Profile Two", "Account Two", "Target", "two@example.com", "retail-secret", "IMAP-01", shippingId, "BILL-01", "CARD-B"],
  ]);
  workbook.addWorksheet("Shipping Info").addRows([
    ["shipping_id", "recipient_name", "phone", "address_line_1", "address_line_2", "city", "state_province", "postal_code", "country"],
    ["SHIP-01", "Example Person", "5551234567", "1 Main St", "", "Austin", "TX", "78701", "US"],
  ]);
  workbook.addWorksheet("Billing Info").addRow([
    "billing_id", "card_group_id", "card_name", "cardholder_name", "card_brand", "card_number", "exp_month", "exp_year", "cvv", "phone", "address_line_1", "address_line_2", "city", "state_province", "postal_code", "country",
  ]);
  workbook.getWorksheet("Billing Info")?.addRows([
    ["BILL-01", "CARD-A", "Card One", "Example Person", "Visa", "4111111111111111", "12", "2030", "123", "5551234567", "2 Billing St", "", "Austin", "TX", "78701", "US"],
    ["BILL-01", "CARD-B", "Card Two", "Example Person", "Mastercard", "5555555555554444", "11", "2031", "456", "5551234567", "2 Billing St", "", "Austin", "TX", "78701", "US"],
  ]);
  const bytes = await workbook.xlsx.writeBuffer();
  return parseAcoBatchWorkbook(bytes as unknown as ArrayBuffer);
}

test("maps multiple retailer accounts to shared addresses and distinct Billing Info card groups", async () => {
  const workbook = await sampleWorkbook();
  const profiles = buildAcoBatchProfiles(workbook);

  assert.deepEqual(validateAcoBatchLinks(workbook), []);
  assert.equal(profiles.length, 2);
  assert.equal(profiles[0].shipping.line1, "1 Main St");
  assert.equal(profiles[0].billing.line1, "2 Billing St");
  assert.equal(profiles[0].cardNumber, "4111111111111111");
  assert.equal(profiles[1].cardNumber, "5555555555554444");
  assert.equal(profiles[0].sameBilling, false);
  assert.equal(profiles[1].shipping.zip, "78701");
});

test("reports invalid workbook links for correction in the review board", async () => {
  const workbook = await sampleWorkbook("MISSING-SHIP");
  assert.deepEqual(validateAcoBatchLinks(workbook), [
    "ACC-01: select a valid shipping address.",
    "ACC-02: select a valid shipping address.",
  ]);
});
