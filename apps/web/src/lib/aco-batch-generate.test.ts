import assert from "node:assert/strict";
import { test } from "node:test";
import { generateAcoBatchFiles } from "./aco-batch-generate";
import type { AcoBatchWorkbook } from "./aco-batch-workbook";

const workbook: AcoBatchWorkbook = {
  imapInfo: [{
    imap_id: "IMAP-01",
    email: "mail@example.com",
    email_provider: "Gmail",
    imap_host: "imap.example.com",
    imap_port: "993",
    imap_security: "SSL/TLS",
    imap_password: "mail-secret",
  }],
  accounts: ["ACC-01", "ACC-02"].map((account_id, index) => ({
    account_id,
    profile_name: `Profile ${index + 1}`,
    account_label: "",
    retailer: "Target",
    retailer_login_email: `user${index + 1}@example.com`,
    retailer_login_password: "retail-secret",
    imap_id: "IMAP-01",
    shipping_id: "SHIP-01",
    billing_id: "",
    card_group_id: "CARD-A",
  })),
  shippingInfo: [],
  billingInfo: [],
};

test("deduplicates shared IMAP links and emits the Shikari CSV contract", () => {
  const result = generateAcoBatchFiles.imapOutput(workbook);
  assert.equal(result.error, null);
  assert.equal(result.content, "imap_server,port,username,password\r\nimap.example.com,993,mail@example.com,mail-secret\r\n");
});

test("emits the Valor IMAP username:password contract once per linked mailbox", () => {
  const result = generateAcoBatchFiles.valorImapOutput(workbook);
  assert.equal(result.error, null);
  assert.equal(result.content, "mail@example.com:mail-secret\n");
});

test("emits retailer account credentials in username:password format", () => {
  const result = generateAcoBatchFiles.accountOutput(workbook);
  assert.equal(result.error, null);
  assert.equal(result.content, "user1@example.com:retail-secret\nuser2@example.com:retail-secret\n");
});

test("rejects credentials that cannot be represented in the account file format", () => {
  const result = generateAcoBatchFiles.accountOutput({
    ...workbook,
    accounts: [{ ...workbook.accounts[0], retailer_login_email: "bad:user@example.com" }],
  });
  assert.match(result.error ?? "", /cannot be represented/);
});
