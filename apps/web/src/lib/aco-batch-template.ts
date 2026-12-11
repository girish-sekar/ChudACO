import ExcelJS from "exceljs";

const sheets = [
  {
    name: "IMAP Info",
    columns: [
      ["imap_id", 18, "Unique key referenced by imap_id on the Retailer Accounts sheet."],
      ["email", 30, "Mailbox email address used to receive retailer verification messages."],
      ["email_provider", 18, "Optional provider label, such as Gmail or Outlook."],
      ["imap_host", 28, "IMAP server hostname."],
      ["imap_port", 12, "IMAP server port, commonly 993."],
      ["imap_security", 18, "Connection security, such as SSL/TLS or STARTTLS."],
      ["imap_password", 28, "Mailbox password or app password. This workbook contains sensitive data."],
    ],
  },
  {
    name: "Retailer Accounts",
    columns: [
      ["account_id", 18, "Unique key for this retailer account row."],
      ["profile_name", 28, "Profile name to include in the generated Valor or Shikari file."],
      ["account_label", 24, "Optional human-readable account label."],
      ["retailer", 20, "Retailer/site associated with this account."],
      ["retailer_login_email", 30, "Email used to sign in to this retailer account."],
      ["retailer_login_password", 30, "Retailer account password. This workbook contains sensitive data."],
      ["imap_id", 18, "Link to an imap_id on the IMAP Info sheet."],
      ["shipping_id", 18, "Link to a shipping_id on the Shipping Info sheet. Reuse one ID across profiles that share an address."],
      ["billing_id", 18, "Link to a billing_id on the Billing Info sheet. Leave blank to use the linked shipping address."],
      ["card_group_id", 18, "Card assignment group. Reuse one ID for accounts that should share a card; use five IDs to split 20 accounts across five cards."],
    ],
  },
  {
    name: "Shipping Info",
    columns: [
      ["shipping_id", 18, "Unique key referenced by shipping_id on the Retailer Accounts sheet."],
      ["recipient_name", 28, "Name for the shipping address."],
      ["phone", 20, "Phone number for the shipping address."],
      ["address_line_1", 32, "Street address."],
      ["address_line_2", 24, "Apartment, suite, or unit, if applicable."],
      ["city", 22, "City."],
      ["state_province", 18, "State or province."],
      ["postal_code", 16, "Postal or ZIP code. Keep as text to preserve leading zeroes."],
      ["country", 18, "Country name or ISO country code."],
    ],
  },
  {
    name: "Billing Info",
    columns: [
      ["billing_id", 18, "Billing address key referenced by billing_id on the Retailer Accounts sheet. Repeat this ID across card rows that share the same billing address."],
      ["card_group_id", 18, "Card group referenced by card_group_id on the Retailer Accounts sheet. Add one billing row per card group."],
      ["card_name", 24, "Card label, matching the Card name field in the Accounts > Cards tab."],
      ["cardholder_name", 28, "Name on the payment card."],
      ["card_brand", 18, "Card brand: Visa, Mastercard, Amex, Discover, DinersClub, or JCB."],
      ["card_number", 24, "Full card number. This workbook contains sensitive payment data."],
      ["exp_month", 14, "Expiration month, 1-12."],
      ["exp_year", 14, "Four-digit expiration year."],
      ["cvv", 14, "Card security code. This workbook contains sensitive payment data."],
      ["phone", 20, "Billing phone number."],
      ["address_line_1", 32, "Billing street address."],
      ["address_line_2", 24, "Apartment, suite, or unit, if applicable."],
      ["city", 22, "City."],
      ["state_province", 18, "State or province."],
      ["postal_code", 16, "Postal or ZIP code. Keep as text to preserve leading zeroes."],
      ["country", 18, "Country name or ISO country code."],
    ],
  },
] as const;

export async function generateAcoBatchTemplate(): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "ChudACO";
  workbook.subject = "Valor and Shikari profile linking template";
  workbook.title = "ACO Linking Workbook Template";
  workbook.description = "Four-sheet template for linking IMAP, retailer accounts, shipping, billing, and card groups.";

  for (const definition of sheets) {
    const worksheet = workbook.addWorksheet(definition.name);
    worksheet.columns = definition.columns.map(([header, width]) => ({
      header,
      key: header,
      width,
      style: { numFmt: "@" },
    }));
    worksheet.views = [{ state: "frozen", ySplit: 1 }];
    worksheet.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: 1, column: definition.columns.length },
    };

    const headerRow = worksheet.getRow(1);
    headerRow.height = 30;
    headerRow.eachCell((cell, columnNumber) => {
      const [, , note] = definition.columns[columnNumber - 1];
      cell.note = note;
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF24334A" } };
      cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
      cell.alignment = { vertical: "middle", wrapText: true };
    });
  }

  const bytes = await workbook.xlsx.writeBuffer();
  return Buffer.from(bytes);
}