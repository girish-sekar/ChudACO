export type StellarAccountExportFile = {
  filename: string;
  mode: "default" | "imap" | "amazon";
};

export function stellarAccountExportFiles(retailers: string[]): StellarAccountExportFile[] {
  const selected = retailers.map((retailer) => retailer.trim().toLowerCase());
  const files: StellarAccountExportFile[] = [];
  if (!selected.length || selected.includes("amazon")) {
    files.push({ filename: "stellar-amazon-accounts.csv", mode: "amazon" });
  }
  if (!selected.length || selected.some((retailer) => retailer !== "amazon")) {
    files.push({ filename: "stellar-accounts.txt", mode: "default" });
  }
  if (selected.includes("costco")) {
    files.push({ filename: "stellar-costco-imap.txt", mode: "imap" });
  }
  return files;
}

export type AmazonAccountCsvRow = [
  email: string, password: string, region: string, authenticatorKey: string,
  accountType: string, cvv: string, loginIp: string, loginMethod: string,
];

export function amazonAccountCsv(rows: AmazonAccountCsvRow[]): string {
  const headers = ["email", "password", "region", "authenticatorKey", "accountType", "cvv", "loginIp", "loginMethod"];
  return [headers, ...rows]
    .map((row) => row.map((value) => /[;"\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value).join(";"))
    .join("\r\n") + "\r\n";
}
