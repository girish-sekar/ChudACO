import assert from "node:assert/strict";
import { test } from "node:test";
import ExcelJS from "exceljs";
import { generateAcoBatchTemplate } from "./aco-batch-template";

test("generates a four-sheet ACO linking workbook with shared-address and card-group keys", async () => {
  const workbook = new ExcelJS.Workbook();
  const bytes = await generateAcoBatchTemplate();
  const arrayBuffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(arrayBuffer).set(bytes);
  await workbook.xlsx.load(arrayBuffer);

  const headers = (sheetName: string) => {
    const sheet = workbook.getWorksheet(sheetName);
    return Array.from({ length: sheet?.columnCount ?? 0 }, (_, index) => sheet?.getCell(1, index + 1).value);
  };

  assert.deepEqual(workbook.worksheets.map((sheet) => sheet.name), [
    "IMAP Info",
    "Retailer Accounts",
    "Shipping Info",
    "Billing Info",
  ]);
  assert.deepEqual(headers("IMAP Info"), [
    "imap_id",
    "email",
    "email_provider",
    "imap_host",
    "imap_port",
    "imap_security",
    "imap_password",
  ]);

  const accountHeaders = headers("Retailer Accounts");
  assert.ok(accountHeaders?.includes("shipping_id"));
  assert.ok(accountHeaders?.includes("billing_id"));
  assert.ok(accountHeaders?.includes("card_group_id"));
  assert.ok(workbook.getWorksheet("Shipping Info")?.getCell("A1").note);

  const billingHeaders = headers("Billing Info");
  for (const header of ["card_name", "cardholder_name", "card_brand", "card_number", "exp_month", "exp_year", "cvv"]) {
    assert.ok(billingHeaders.includes(header), `Billing Info is missing ${header}`);
  }
});
