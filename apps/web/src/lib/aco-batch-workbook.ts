import ExcelJS from "exceljs";
import { detectCardType, validCard, type ConvertibleProfile, type ProfileAddress } from "./profile-convert";

export type AcoBatchImap = {
  imap_id: string;
  email: string;
  email_provider: string;
  imap_host: string;
  imap_port: string;
  imap_security: string;
  imap_password: string;
};

export type AcoBatchAccount = {
  account_id: string;
  profile_name: string;
  account_label: string;
  retailer: string;
  retailer_login_email: string;
  retailer_login_password: string;
  imap_id: string;
  shipping_id: string;
  billing_id: string;
  card_group_id: string;
};

export type AcoBatchShipping = {
  shipping_id: string;
  recipient_name: string;
  phone: string;
  address_line_1: string;
  address_line_2: string;
  city: string;
  state_province: string;
  postal_code: string;
  country: string;
};

export type AcoBatchBilling = {
  billing_id: string;
  card_group_id: string;
  card_name: string;
  cardholder_name: string;
  card_brand: string;
  card_number: string;
  exp_month: string;
  exp_year: string;
  cvv: string;
  phone: string;
  address_line_1: string;
  address_line_2: string;
  city: string;
  state_province: string;
  postal_code: string;
  country: string;
};

export type AcoBatchWorkbook = {
  imapInfo: AcoBatchImap[];
  accounts: AcoBatchAccount[];
  shippingInfo: AcoBatchShipping[];
  billingInfo: AcoBatchBilling[];
};

const sheetColumns = {
  "IMAP Info": ["imap_id", "email", "email_provider", "imap_host", "imap_port", "imap_security", "imap_password"],
  "Retailer Accounts": ["account_id", "profile_name", "account_label", "retailer", "retailer_login_email", "retailer_login_password", "imap_id", "shipping_id", "billing_id", "card_group_id"],
  "Shipping Info": ["shipping_id", "recipient_name", "phone", "address_line_1", "address_line_2", "city", "state_province", "postal_code", "country"],
  "Billing Info": ["billing_id", "card_group_id", "card_name", "cardholder_name", "card_brand", "card_number", "exp_month", "exp_year", "cvv", "phone", "address_line_1", "address_line_2", "city", "state_province", "postal_code", "country"],
} as const;

function readRows<T extends Record<string, string>>(
  workbook: ExcelJS.Workbook,
  sheetName: keyof typeof sheetColumns,
): T[] {
  const worksheet = workbook.getWorksheet(sheetName);
  if (!worksheet) throw new Error(`The workbook is missing the "${sheetName}" sheet.`);

  const headerIndexes = new Map<string, number>();
  for (let column = 1; column <= worksheet.columnCount; column += 1) {
    const header = worksheet.getCell(1, column).text.trim().toLowerCase();
    if (header) headerIndexes.set(header, column);
  }
  const missing = sheetColumns[sheetName].filter((column) => !headerIndexes.has(column));
  if (missing.length) throw new Error(`The "${sheetName}" sheet is missing columns: ${missing.join(", ")}.`);

  const records: T[] = [];
  for (let rowNumber = 2; rowNumber <= worksheet.rowCount; rowNumber += 1) {
    const row = worksheet.getRow(rowNumber);
    const record = Object.fromEntries(sheetColumns[sheetName].map((header) => {
      const index = headerIndexes.get(header)!;
      return [header, String(row.getCell(index).text ?? "").trim()];
    })) as T;
    if (Object.values(record).some(Boolean)) records.push(record);
  }
  return records;
}

function assertUniqueIds<T extends Record<string, string>>(rows: T[], idField: keyof T, sheetName: string): void {
  const seen = new Set<string>();
  for (const row of rows) {
    const id = row[idField].trim();
    if (!id) throw new Error(`Every populated row on "${sheetName}" needs a ${String(idField)}.`);
    if (seen.has(id)) throw new Error(`The ${String(idField)} "${id}" appears more than once on "${sheetName}".`);
    seen.add(id);
  }
}

export async function parseAcoBatchWorkbook(bytes: ArrayBuffer): Promise<AcoBatchWorkbook> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(bytes);
  } catch {
    throw new Error("Could not read this Excel workbook. Upload the ACO linking template as an .xlsx file.");
  }

  const imapInfo = readRows<AcoBatchImap>(workbook, "IMAP Info");
  const accounts = readRows<AcoBatchAccount>(workbook, "Retailer Accounts");
  const shippingInfo = readRows<AcoBatchShipping>(workbook, "Shipping Info");
  const billingInfo = readRows<AcoBatchBilling>(workbook, "Billing Info");
  if (!accounts.length) throw new Error("Add at least one retailer account before uploading.");
  if (accounts.length > 1000) throw new Error("The workbook can contain at most 1,000 retailer accounts.");

  assertUniqueIds(imapInfo, "imap_id", "IMAP Info");
  assertUniqueIds(accounts, "account_id", "Retailer Accounts");
  assertUniqueIds(shippingInfo, "shipping_id", "Shipping Info");
  const billingGroups = new Set<string>();
  for (const row of billingInfo) {
    if (!row.card_group_id) throw new Error("Every populated row on \"Billing Info\" needs a card_group_id.");
    if (billingGroups.has(row.card_group_id)) throw new Error(`The card_group_id "${row.card_group_id}" appears more than once on "Billing Info".`);
    billingGroups.add(row.card_group_id);
  }

  return { imapInfo, accounts, shippingInfo, billingInfo };
}

function splitName(value: string): [string, string] {
  const [first = "", ...rest] = value.trim().split(/\s+/);
  return [first, rest.join(" ")];
}

function profileAddress(
  row: AcoBatchShipping | AcoBatchBilling,
  name: string,
): ProfileAddress {
  const [firstName, lastName] = splitName(name);
  return {
    firstName,
    lastName,
    line1: row.address_line_1,
    line2: row.address_line_2,
    city: row.city,
    state: row.state_province,
    zip: row.postal_code,
    country: row.country || "US",
  };
}

export function buildAcoBatchProfiles(
  workbook: AcoBatchWorkbook,
): ConvertibleProfile[] {
  const shippingById = new Map(workbook.shippingInfo.map((row) => [row.shipping_id, row]));
  const billingByGroup = new Map<string, AcoBatchBilling>();
  for (const row of workbook.billingInfo) {
    if (billingByGroup.has(row.card_group_id)) {
      throw new Error(`The card_group_id "${row.card_group_id}" appears more than once on Billing Info.`);
    }
    billingByGroup.set(row.card_group_id, row);
  }

  return workbook.accounts.map((account) => {
    const shipping = shippingById.get(account.shipping_id);
    if (!shipping) throw new Error(`${account.account_id}: shipping_id "${account.shipping_id}" does not match a Shipping Info row.`);
    const card = billingByGroup.get(account.card_group_id);
    if (!account.card_group_id || !card) throw new Error(`${account.account_id}: add a Billing Info row for card group "${account.card_group_id || "(blank)"}".`);
    if (card.billing_id !== account.billing_id) {
      throw new Error(`${account.account_id}: billing address "${account.billing_id}" does not match card group "${account.card_group_id}".`);
    }

    const [billFirst, billLast] = splitName(card.cardholder_name || shipping.recipient_name);
    const shippingAddress = profileAddress(shipping, shipping.recipient_name);
    const billingAddress = account.billing_id ? profileAddress(card, card.cardholder_name) : shippingAddress;
    const month = card.exp_month.padStart(2, "0");
    const year = card.exp_year.length === 2 ? `20${card.exp_year}` : card.exp_year;
    if (!account.profile_name.trim()) throw new Error(`${account.account_id}: profile_name is required for profile exports.`);
    if (!/^\S+@\S+\.\S+$/.test(account.retailer_login_email)) throw new Error(`${account.account_id}: retailer_login_email is missing or invalid.`);
    if (!card.card_name.trim() || !card.cardholder_name.trim() || !card.card_brand.trim()) {
      throw new Error(`Card group "${account.card_group_id}" needs card name, cardholder name, and card brand.`);
    }
    if (!shippingAddress.line1 || !shippingAddress.city || !shippingAddress.state || !shippingAddress.zip) {
      throw new Error(`${account.account_id}: the linked shipping address needs street, city, state/province, and postal code.`);
    }
    if (account.billing_id && (!billingAddress.line1 || !billingAddress.city || !billingAddress.state || !billingAddress.zip)) {
      throw new Error(`${account.account_id}: the linked billing address needs street, city, state/province, and postal code.`);
    }
    const cardNumber = card.card_number.replace(/\D/g, "");
    if (!validCard(cardNumber, month, year, card.cvv)) {
      throw new Error(`Card group "${account.card_group_id}" has incomplete or invalid payment details.`);
    }

    const sameBilling = !account.billing_id;
    return {
      name: account.profile_name,
      email: account.retailer_login_email,
      phone: shipping.phone || card.phone || "",
      cardHolder: card.cardholder_name || `${billFirst} ${billLast}`.trim(),
      cardNumber,
      cardMonth: month,
      cardYear: year,
      cardCvv: card.cvv,
      cardType: card.card_brand.toLowerCase().includes("amex") || card.card_brand.toLowerCase().includes("american")
        ? "amex"
        : card.card_brand.toLowerCase().replace(/[\s.-]/g, "") || detectCardType(cardNumber),
      sameBilling,
      shipping: shippingAddress,
      billing: sameBilling ? shippingAddress : billingAddress,
    };
  });
}

export function validateAcoBatchLinks(workbook: AcoBatchWorkbook): string[] {
  const imapIds = new Set(workbook.imapInfo.map((row) => row.imap_id));
  const shippingIds = new Set(workbook.shippingInfo.map((row) => row.shipping_id));
  const billingByGroup = new Map(workbook.billingInfo.map((row) => [row.card_group_id, row]));
  const billingIds = new Set(workbook.billingInfo.map((row) => row.billing_id).filter(Boolean));
  return workbook.accounts.flatMap((account) => [
    account.imap_id && !imapIds.has(account.imap_id) ? `${account.account_id}: unknown IMAP ID "${account.imap_id}".` : null,
    !account.shipping_id || !shippingIds.has(account.shipping_id) ? `${account.account_id}: select a valid shipping address.` : null,
    account.billing_id && !billingIds.has(account.billing_id) ? `${account.account_id}: unknown billing ID "${account.billing_id}".` : null,
    !billingByGroup.has(account.card_group_id) ? `${account.account_id}: add a Billing Info row for card group "${account.card_group_id || "(blank)"}".` : null,
    account.card_group_id && billingByGroup.has(account.card_group_id) && billingByGroup.get(account.card_group_id)?.billing_id !== account.billing_id
      ? `${account.account_id}: billing ID and card group point to different Billing Info rows.`
      : null,
  ].filter((issue): issue is string => issue !== null));
}