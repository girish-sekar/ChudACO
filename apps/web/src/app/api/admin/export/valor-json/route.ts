import { prisma } from "@chudaco/db";
import { google } from "googleapis";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getAdminDiscordIds, getAuthenticatedContext } from "@/lib/api-auth";
import { resolveExportEmail } from "@/lib/export-email";
import { getGoogleSheetsConfig } from "@/lib/payment-info";
import { findSheetCardRow } from "@/lib/sheet-card";
import { withRetailerProfile } from "@/lib/aco-library";
import { accountIdFilter } from "@/lib/admin-export";
import { finishPullExport, type IncludedAccountPull } from "@/lib/account-pulls";

const querySchema = z.object({
  retailer: z.string().trim().min(1).optional(),
  retailers: z.string().trim().min(1).optional(),
});

function parseRetailerFilters(single?: string, multiple?: string): string[] {
  const fromSingle = single ? [single.trim()] : [];
  const fromMultiple = multiple
    ? multiple
        .split(",")
        .map((value) => value.trim())
        .filter((value) => value.length > 0)
    : [];

  return [...new Set([...fromSingle, ...fromMultiple])];
}

function splitName(value: string | null | undefined) {
  const trimmed = (value ?? "").trim();
  if (!trimmed) {
    return { firstName: "", lastName: "" };
  }

  const parts = trimmed.split(/\s+/);
  if (parts.length <= 1) {
    return { firstName: trimmed, lastName: "" };
  }

  return {
    firstName: parts[0],
    lastName: parts.slice(1).join(" "),
  };
}

function splitAddress(value: string | null | undefined) {
  const normalized = (value ?? "").replace(/\r\n/g, "\n").trim();
  if (!normalized) {
    return { address: "", address2: "" };
  }

  const lines = normalized
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  return {
    address: lines[0] ?? "",
    address2: lines.slice(1).join(" "),
  };
}

function formatPhone(value: string | null | undefined) {
  return (value ?? "").trim();
}

const stateNames: Record<string, string> = {
  AL: "Alabama",
  AK: "Alaska",
  AZ: "Arizona",
  AR: "Arkansas",
  CA: "California",
  CO: "Colorado",
  CT: "Connecticut",
  DE: "Delaware",
  FL: "Florida",
  GA: "Georgia",
  HI: "Hawaii",
  ID: "Idaho",
  IL: "Illinois",
  IN: "Indiana",
  IA: "Iowa",
  KS: "Kansas",
  KY: "Kentucky",
  LA: "Louisiana",
  ME: "Maine",
  MD: "Maryland",
  MA: "Massachusetts",
  MI: "Michigan",
  MN: "Minnesota",
  MS: "Mississippi",
  MO: "Missouri",
  MT: "Montana",
  NE: "Nebraska",
  NV: "Nevada",
  NH: "New Hampshire",
  NJ: "New Jersey",
  NM: "New Mexico",
  NY: "New York",
  NC: "North Carolina",
  ND: "North Dakota",
  OH: "Ohio",
  OK: "Oklahoma",
  OR: "Oregon",
  PA: "Pennsylvania",
  RI: "Rhode Island",
  SC: "South Carolina",
  SD: "South Dakota",
  TN: "Tennessee",
  TX: "Texas",
  UT: "Utah",
  VT: "Vermont",
  VA: "Virginia",
  WA: "Washington",
  WV: "West Virginia",
  WI: "Wisconsin",
  WY: "Wyoming",
  DC: "District of Columbia",
};

function formatStateName(value: string | null | undefined) {
  const normalized = (value ?? "").trim();
  if (!normalized) return "";

  const abbreviationMatch = stateNames[normalized.toUpperCase()];
  if (abbreviationMatch) return abbreviationMatch;

  const fullNameMatch = Object.values(stateNames).find(
    (name) => name.toLowerCase() === normalized.toLowerCase(),
  );
  return fullNameMatch ?? normalized;
}

function formatExpYear(value: string | number | null | undefined) {
  const normalized = String(value ?? "").trim();
  if (!normalized) return "";

  const year = normalized.replace(/[^0-9]/g, "");
  if (!year) return "";

  if (year.length === 2) {
    return `20${year}`;
  }

  return year.length >= 4 ? year.slice(0, 4) : year;
}

function formatExpMonth(value: string | number | null | undefined) {
  const normalized = String(value ?? "").trim();
  if (!normalized) return "";

  const month = normalized.replace(/[^0-9]/g, "");
  if (!month) return "";

  const numeric = Number(month);
  if (!Number.isFinite(numeric) || numeric < 1 || numeric > 12) {
    return month.padStart(2, "0");
  }

  return String(numeric).padStart(2, "0");
}

function normalizeCardType(value: string | null | undefined) {
  const type = (value ?? "").trim().toLowerCase();
  if (!type) return "";
  if (type.includes("amex")) return "amex";
  if (type.includes("visa")) return "visa";
  if (type.includes("mastercard") || type.includes("mc")) return "mastercard";
  if (type.includes("discover")) return "discover";
  return type;
}

function formatCardNumber(value: string, cardType: string): string {
  const digits = value.replace(/\D/g, "");
  if (digits.length < 12 || digits.length > 19) return value;
  if (cardType === "amex" && digits.length === 15) {
    return `${digits.slice(0, 4)} ${digits.slice(4, 10)} ${digits.slice(10)}`;
  }
  if (["visa", "mastercard", "discover"].includes(cardType)) {
    return digits.replace(/(\d{4})(?=\d)/g, "$1 ");
  }
  return value;
}

async function getGoogleSheetRows(): Promise<string[][]> {
  const { spreadsheetId, sheetName, keyPath } = getGoogleSheetsConfig();
  const auth = new google.auth.GoogleAuth({
    keyFile: keyPath,
    scopes: ["https://www.googleapis.com/auth/spreadsheets.readonly"],
  });
  const sheets = google.sheets({ version: "v4", auth });
  const response = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `${sheetName}!A:AD`,
  });

  return (response.data.values ?? []).map((row) => row.map((value) => String(value ?? "")));
}

export async function GET(request: NextRequest) {
  const authContext = await getAuthenticatedContext();
  if (!authContext) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const admins = getAdminDiscordIds();
  if (!admins.has(authContext.discordId)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const parsed = querySchema.safeParse({
    retailer: request.nextUrl.searchParams.get("retailer") ?? undefined,
    retailers: request.nextUrl.searchParams.get("retailers") ?? undefined,
  });

  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid query parameters", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const userFilters = parseRetailerFilters(parsed.data.retailer, parsed.data.retailers);
  if (userFilters.length === 0) {
    return NextResponse.json(
      { error: "Valor export requires at least one retailer selection." },
      { status: 400 },
    );
  }

  const effectiveRetailerFilters = userFilters;

  if (effectiveRetailerFilters.length === 0) {
    return new NextResponse("{}", {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": "attachment; filename=valor-accounts.json",
      },
    });
  }

  const accounts = await prisma.acoAccount.findMany({
    where: {
      ...await accountIdFilter(request),
      OR: [
        ...effectiveRetailerFilters.map((retailer) => ({
          retailer: { equals: retailer, mode: "insensitive" as const },
        })),
        ...effectiveRetailerFilters.map((retailer) => ({
          retailerLogins: {
            some: {
              retailer: { equals: retailer, mode: "insensitive" as const },
            },
          },
        })),
      ],
    },
    orderBy: [{ retailer: "asc" }, { label: "asc" }],
    include: {
      cardOnFile: true,
      retailerCards: true,
      retailerLogins: true,
      retailerProfiles: { include: { profile: true } },
    },
  });

  const sheetRows = await getGoogleSheetRows();

  // Drop disabled retailer logins before any matching/selection logic runs.
  const accountsWithEnabledLogins = accounts.map((account) => ({
    ...account,
    retailerLogins: (account.retailerLogins.length > 0
      ? account.retailerLogins
      : [{ retailer: account.retailer, loginEmail: account.loginEmail, enabled: true }]
    ).filter((login) => login.enabled !== false),
  }));

  const included: IncludedAccountPull[] = [];
  const payload = Object.fromEntries(
    accountsWithEnabledLogins
      .filter((account) => {
        return account.retailerLogins.some((login) =>
          effectiveRetailerFilters.some((retailer) => retailer.toLowerCase() === login.retailer.toLowerCase()),
        );
      })
      .map((loadedAccount) => {
        const selectedRetailer =
          effectiveRetailerFilters.find((retailer) =>
            loadedAccount.retailerLogins.some((login) => login.retailer.toLowerCase() === retailer.toLowerCase()),
          ) ?? effectiveRetailerFilters[0];
        const account = withRetailerProfile(loadedAccount, selectedRetailer);
        included.push({ id: loadedAccount.id, retailer: selectedRetailer });
        const selectedCard =
          account.retailerCards.find((card) => card.retailer.toLowerCase() === selectedRetailer.toLowerCase()) ??
          account.cardOnFile;
        const matchingRow = findSheetCardRow(sheetRows, account, selectedCard, selectedCard ? selectedRetailer : null);

        const shippingName = splitName(account.shippingName ?? account.billingName ?? account.botProfileName ?? "");
        const billingName = splitName(
          account.billingSameAsShipping ? account.shippingName ?? account.billingName : account.billingName ?? account.shippingName ?? "",
        );
        const shippingAddress = splitAddress(account.shippingAddr);
        const billingAddress = splitAddress(
          account.billingSameAsShipping ? account.shippingAddr ?? account.billingAddr : account.billingAddr,
        );

        const cardNumber = matchingRow?.[5] ?? (selectedCard?.last4 ? `•••• ${selectedCard.last4}` : "");
        const cardType = normalizeCardType(matchingRow?.[4] || selectedCard?.cardBrand || "");
        const cardMonth = formatExpMonth(matchingRow?.[6] ?? (selectedCard?.expMonth != null ? String(selectedCard.expMonth) : ""));
        const cardYear = formatExpYear(matchingRow?.[7] ?? (selectedCard?.expYear != null ? String(selectedCard.expYear) : ""));
        const cardholderName = matchingRow?.[3] ?? selectedCard?.cardholderName ?? "";
        const cvv = matchingRow?.[8] ?? "";

        const item = {
          name: account.botProfileName,
          email: resolveExportEmail(account, selectedRetailer),
          phoneNumber: formatPhone(account.shippingPhone ?? account.billingPhone),
          billingSameAsShipping: account.billingSameAsShipping,
          oneCheckout: account.onlyOneCheckout,
          quickTask: false,
          card: {
            holder: cardholderName || `${shippingName.firstName} ${shippingName.lastName}`.trim(),
            number: formatCardNumber(cardNumber, cardType),
            expiration: cardMonth && cardYear ? `${cardMonth}/${cardYear.slice(-2)}` : "",
            cvv,
            type: cardType,
          },
          shipping: {
            firstName: shippingName.firstName,
            lastName: shippingName.lastName,
            addressLine1: shippingAddress.address,
            addressLine2: shippingAddress.address2,
            city: account.shippingCity ?? "",
            countryName: "United States",
            countryCode: "US",
            state: formatStateName(account.shippingState),
            zipCode: account.shippingZip ?? "",
          },
          billing: {
            firstName: billingName.firstName,
            lastName: billingName.lastName,
            addressLine1: billingAddress.address,
            addressLine2: billingAddress.address2,
            city: account.billingCity ?? account.shippingCity ?? "",
            countryName: "United States",
            countryCode: "US",
            state: formatStateName(account.billingState ?? account.shippingState),
            zipCode: account.billingZip ?? account.shippingZip ?? "",
          },
          id: account.id,
          totalSpent: 0,
        };

        return [account.id, item];
      }),
  );

  return finishPullExport(request, authContext.discordId, "profiles", included, new NextResponse(JSON.stringify(payload, null, 2), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": "attachment; filename=valor-accounts.json",
    },
  }));
}

export { GET as POST };
