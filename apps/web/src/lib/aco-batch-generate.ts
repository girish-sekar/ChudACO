import { buildAcoBatchProfiles, type AcoBatchImap, type AcoBatchWorkbook } from "@/lib/aco-batch-workbook";
import { convertProfiles, type ConvertResult, type ConvertFormat, type ConvertibleProfile } from "@/lib/profile-convert";

function csvField(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export const generateAcoBatchFiles = {
  profiles: buildAcoBatchProfiles,

  profileOutput(profiles: ConvertibleProfile[], format: Extract<ConvertFormat, "valor" | "shikari">): ConvertResult {
    return convertProfiles(profiles, format);
  },

  imapOutput(workbook: AcoBatchWorkbook): { content: string; error: string | null } {
    const imapById = new Map(workbook.imapInfo.map((row) => [row.imap_id, row]));
    const usedIds = Array.from(new Set(workbook.accounts.map((account) => account.imap_id).filter(Boolean)));
    if (!usedIds.length || workbook.accounts.some((account) => !account.imap_id)) {
      return { content: "", error: "Link every retailer account to an IMAP ID before generating the IMAP file." };
    }

    const records: AcoBatchImap[] = [];
    for (const id of usedIds) {
      const record = imapById.get(id);
      if (!record) return { content: "", error: `IMAP ID "${id}" does not match an IMAP Info row.` };
      if (!record.imap_host || !record.imap_port || !record.email || !record.imap_password) {
        return { content: "", error: `IMAP record "${id}" needs host, port, email, and password.` };
      }
      if (!/^\d+$/.test(record.imap_port) || /[\r\n]/.test(record.imap_password)) {
        return { content: "", error: `IMAP record "${id}" has an invalid port or password.` };
      }
      records.push(record);
    }

    return {
      content: [
        "imap_server,port,username,password",
        ...records.map((record) => [record.imap_host, record.imap_port, record.email, record.imap_password].map(csvField).join(",")),
      ].join("\r\n") + "\r\n",
      error: null,
    };
  },

  valorImapOutput(workbook: AcoBatchWorkbook): { content: string; error: string | null } {
    const imapById = new Map(workbook.imapInfo.map((row) => [row.imap_id, row]));
    const usedIds = Array.from(new Set(workbook.accounts.map((account) => account.imap_id).filter(Boolean)));
    if (!usedIds.length || workbook.accounts.some((account) => !account.imap_id)) {
      return { content: "", error: "Link every retailer account to an IMAP ID before generating the Valor IMAP file." };
    }

    const lines: string[] = [];
    for (const id of usedIds) {
      const record = imapById.get(id);
      if (!record) return { content: "", error: `IMAP ID "${id}" does not match an IMAP Info row.` };
      if (!record.email || !record.imap_password) {
        return { content: "", error: `IMAP record "${id}" needs email and password.` };
      }
      if (/[:\r\n]/.test(record.email) || /[\r\n]/.test(record.imap_password)) {
        return { content: "", error: `IMAP record "${id}" credentials cannot be represented in username:password format.` };
      }
      lines.push(`${record.email}:${record.imap_password}`);
    }
    return { content: `${Array.from(new Set(lines)).join("\n")}\n`, error: null };
  },

  accountOutput(workbook: AcoBatchWorkbook): { content: string; error: string | null } {
    const lines: string[] = [];
    for (const account of workbook.accounts) {
      if (!account.retailer_login_email || !account.retailer_login_password) {
        return { content: "", error: `Account "${account.account_id}" needs retailer login email and password.` };
      }
      if (/[:\r\n]/.test(account.retailer_login_email) || /[\r\n]/.test(account.retailer_login_password)) {
        return { content: "", error: `Account "${account.account_id}" credentials cannot be represented in username:password format.` };
      }
      lines.push(`${account.retailer_login_email}:${account.retailer_login_password}`);
    }
    return { content: `${Array.from(new Set(lines)).join("\n")}\n`, error: null };
  },
};