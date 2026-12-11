import { decrypt, getImapEncryptionKeyFromEnv, prisma } from "@chudaco/db";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getAdminDiscordIds, getAuthenticatedContext } from "@/lib/api-auth";
import { accountIdFilter } from "@/lib/admin-export";
import { finishPullExport, type IncludedAccountPull } from "@/lib/account-pulls";
import { decryptRetailerSecret, retailerLoginSelect } from "@/lib/retailer-login";
import { amazonAccountCsv, type AmazonAccountCsvRow } from "@/lib/stellar-export";

const querySchema = z.object({
  category: z.string().trim().toLowerCase().optional(),
  retailer: z.string().trim().min(1).optional(),
  retailers: z.string().trim().min(1).optional(),
  mode: z.enum(["default", "imap", "amazon"]).optional(),
});

const HAYHA_RETAILERS = ["Target", "Bandai"];
const STELLAR_RETAILERS = [
  "Pokemon Center",
  "Pokémon Center",
  "PKC",
  "PokemonCenter",
  "Sam's Club",
  "Sams Club",
  "Costco",
  "Amazon",
];

function isHayhaRetailer(retailer: string): boolean {
  const norm = retailer.trim().toLowerCase();
  return norm === "target" || norm === "bandai";
}

function isStellarRetailer(retailer: string): boolean {
  const norm = retailer.trim().toLowerCase();
  return (
    norm === "pokemon center" ||
    norm === "pokémon center" ||
    norm === "pkc" ||
    norm === "pokemoncenter" ||
    norm === "sam's club" ||
    norm === "sams club" ||
    norm === "sam club" ||
    norm === "costco" ||
    norm === "amazon"
  );
}

function isCostcoRetailer(retailer: string): boolean {
  return retailer.trim().toLowerCase() === "costco";
}

function parseEncryptedValue(value: string | null, iv: string | null): string | null {
  if (!value || !iv) {
    return null;
  }

  const [ciphertext, authTag] = value.split(":");
  if (!ciphertext || !authTag) {
    return null;
  }

  try {
    const key = getImapEncryptionKeyFromEnv();
    return decrypt(ciphertext, iv, authTag, key);
  } catch {
    return null;
  }
}

function normalizeProvider(emailProvider: string | null, imapHost: string, email: string): string {
  if (emailProvider && emailProvider.trim()) {
    return emailProvider.trim().toLowerCase();
  }

  const host = imapHost.toLowerCase();
  if (host.includes("gmail")) return "gmail";
  if (host.includes("icloud") || host.includes("me.com")) return "icloud";
  if (host.includes("yahoo")) return "yahoo";
  if (host.includes("outlook") || host.includes("office365") || host.includes("hotmail")) return "outlook";
  if (host.includes("aol")) return "aol";
  if (host.includes("proton")) return "proton";

  const domain = email.split("@")[1]?.toLowerCase() ?? "";
  if (domain.includes("gmail")) return "gmail";
  if (domain.includes("icloud") || domain.includes("me.com")) return "icloud";
  if (domain.includes("yahoo")) return "yahoo";
  if (domain.includes("outlook") || domain.includes("hotmail") || domain.includes("live")) return "outlook";

  return "other";
}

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
    category: request.nextUrl.searchParams.get("category") ?? undefined,
    retailer: request.nextUrl.searchParams.get("retailer") ?? undefined,
    retailers: request.nextUrl.searchParams.get("retailers") ?? undefined,
    mode: request.nextUrl.searchParams.get("mode") ?? undefined,
  });

  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid query parameters", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const userFilters = parseRetailerFilters(parsed.data.retailer, parsed.data.retailers);
  const category = parsed.data.category;
  const exportMode = parsed.data.mode ?? (
    category === "stellar" && userFilters.length > 0 && userFilters.every((retailer) => retailer.toLowerCase() === "amazon")
      ? "amazon" : "default"
  );
  if (exportMode === "amazon" && category !== "stellar") {
    return NextResponse.json({ error: "Amazon CSV is only supported for Stellar exports." }, { status: 400 });
  }

  let effectiveRetailerFilters: string[] = [];
  let isCategoryFilter = false;

  if (category === "hayha") {
    isCategoryFilter = true;
    effectiveRetailerFilters = userFilters.length > 0 ? userFilters.filter(isHayhaRetailer) : HAYHA_RETAILERS;
  } else if (category === "stellar") {
    isCategoryFilter = true;
    effectiveRetailerFilters = userFilters.length > 0 ? userFilters.filter(isStellarRetailer) : STELLAR_RETAILERS;
  } else if (category === "valor") {
    isCategoryFilter = true;
    if (userFilters.length === 0) {
      return NextResponse.json(
        { error: "Select at least one retailer before exporting Valor accounts." },
        { status: 400 },
      );
    }
    effectiveRetailerFilters = userFilters;
  } else {
    effectiveRetailerFilters = userFilters;
  }

  // If a category was requested and explicit user filters had 0 intersection, return empty
  if (isCategoryFilter && userFilters.length > 0 && effectiveRetailerFilters.length === 0) {
    const filename =
      category === "hayha"
        ? "hayha-accounts.txt"
        : category === "stellar"
          ? "stellar-accounts.txt"
          : "valor-accounts.txt";
    return new NextResponse("", {
      status: 200,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Content-Disposition": `attachment; filename=${filename}`,
      },
    });
  }

  const where =
    effectiveRetailerFilters.length === 0
      ? undefined
      : {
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
        };

  const accounts = await prisma.acoAccount.findMany({
    where: { ...where, ...await accountIdFilter(request) },
    orderBy: [{ retailer: "asc" }, { label: "asc" }],
    select: {
      id: true,
      retailer: true,
      loginEmail: true,
      email: true,
      emailProvider: true,
      imapHost: true,
      encryptedPassword: true,
      encryptionIv: true,
      encryptedLoginPassword: true,
      loginPasswordIv: true,
      imapConfig: {
        select: {
          email: true,
          encryptedPassword: true,
          encryptionIv: true,
        },
      },
      retailerLogins: {
        select: retailerLoginSelect,
      },
    },
  });

  const included: IncludedAccountPull[] = [];
  if (exportMode === "amazon") {
    const rows: AmazonAccountCsvRow[] = [];
    try {
      for (const account of accounts) {
        for (const login of account.retailerLogins) {
          if (!login.enabled || login.retailer.toLowerCase() !== "amazon" ||
              !effectiveRetailerFilters.some((retailer) => retailer.toLowerCase() === "amazon")) continue;
          if (!login.loginEmail || !login.region || !["business", "personal"].includes(login.accountType)) {
            throw new Error("Incomplete Amazon account details");
          }
          rows.push([
            login.loginEmail,
            decryptRetailerSecret(login.encryptedLoginPassword, login.loginPasswordIv),
            login.region,
            decryptRetailerSecret(login.encryptedAuthenticatorKey, login.authenticatorKeyIv),
            login.accountType,
            login.encryptedCvv || login.cvvIv ? decryptRetailerSecret(login.encryptedCvv, login.cvvIv) : "",
            process.env.AMAZON_STELLAR_LOGIN_IP?.trim() ?? "",
            "request",
          ]);
          included.push({ id: account.id, retailer: login.retailer });
        }
      }
    } catch (error) {
      console.error("Amazon account export failed:", error instanceof Error ? error.name : "Unknown error");
      return NextResponse.json(
        { error: "Unable to export Amazon accounts. Check that each enabled Amazon login has a password, region, account type, and authenticator key, and that the encryption key is configured correctly." },
        { status: 422 },
      );
    }
    return finishPullExport(request, authContext.discordId, "amazon-accounts", included, new NextResponse(amazonAccountCsv(rows), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": "attachment; filename=stellar-amazon-accounts.csv",
      },
    }));
  }
  const lines = accounts
    .flatMap((account) => {
      const entries =
        account.retailerLogins.length > 0
          ? account.retailerLogins
          : [
              {
                retailer: account.retailer,
                loginEmail: account.loginEmail ?? "",
                encryptedLoginPassword: account.encryptedLoginPassword ?? "",
                loginPasswordIv: account.loginPasswordIv ?? "",
                enabled: true,
              },
            ];

      return entries
        .filter((entry) => {
          if (!entry.enabled) {
            return false;
          }

          if (exportMode === "imap") {
            if (category === "valor") {
              return (
                effectiveRetailerFilters.length === 0 ||
                effectiveRetailerFilters.some((r) => r.toLowerCase() === entry.retailer.toLowerCase())
              );
            }
            return (
              isCostcoRetailer(entry.retailer) &&
              (effectiveRetailerFilters.length === 0 ||
                effectiveRetailerFilters.some((r) => r.toLowerCase() === entry.retailer.toLowerCase()))
            );
          }

          if (category === "hayha") {
            return (
              isHayhaRetailer(entry.retailer) &&
              (effectiveRetailerFilters.length === 0 ||
                effectiveRetailerFilters.some((r) => r.toLowerCase() === entry.retailer.toLowerCase()))
            );
          }
          if (category === "stellar") {
            return (
              entry.retailer.toLowerCase() !== "amazon" &&
              isStellarRetailer(entry.retailer) &&
              (effectiveRetailerFilters.length === 0 ||
                effectiveRetailerFilters.some((r) => r.toLowerCase() === entry.retailer.toLowerCase()))
            );
          }
          if (category === "valor") {
            return (
              effectiveRetailerFilters.length === 0 ||
              effectiveRetailerFilters.some((r) => r.toLowerCase() === entry.retailer.toLowerCase())
            );
          }
          if (effectiveRetailerFilters.length === 0) {
            return true;
          }

          return effectiveRetailerFilters.some(
            (retailer) => retailer.toLowerCase() === entry.retailer.toLowerCase(),
          );
        })
        .map((entry) => {
          const includeLine = (line: string) => {
            included.push({ id: account.id, retailer: entry.retailer });
            return line;
          };
          const retailLoginPassword = parseEncryptedValue(
            entry.encryptedLoginPassword,
            entry.loginPasswordIv,
          );

          if (exportMode === "imap") {
            if (category === "valor") {
              const imapConfig = account.imapConfig;
              const imapEmail = imapConfig?.email ?? account.email;
              const imapPassword = parseEncryptedValue(
                imapConfig?.encryptedPassword ?? account.encryptedPassword,
                imapConfig?.encryptionIv ?? account.encryptionIv,
              );
              if (!imapEmail || !imapPassword || /[:\r\n]/.test(imapEmail) || /[\r\n]/.test(imapPassword)) {
                return null;
              }
              return includeLine(`${imapEmail}:${imapPassword}`);
            }

            const imapPassword = parseEncryptedValue(account.encryptedPassword, account.encryptionIv);
            if (!imapPassword || !account.email || !account.imapHost) {
              return null;
            }

            return includeLine(`${account.imapHost};${account.email};${imapPassword}`);
          }

          if (!entry.loginEmail) {
            return null;
          }

          if (category === "stellar" && isCostcoRetailer(entry.retailer)) {
            return includeLine(`${entry.loginEmail};${retailLoginPassword ?? ""}`);
          }

          if (category === "valor") {
            if (!retailLoginPassword || /[:\r\n]/.test(entry.loginEmail) || /[\r\n]/.test(retailLoginPassword)) {
              return null;
            }
            return includeLine(`${entry.loginEmail}:${retailLoginPassword}`);
          }

          const imapPassword = parseEncryptedValue(account.encryptedPassword, account.encryptionIv);
          if (!imapPassword || !account.email || !account.imapHost) {
            return null;
          }

          const provider = normalizeProvider(account.emailProvider, account.imapHost, account.email);
          return includeLine(`${entry.loginEmail}:::${retailLoginPassword ?? ""}:::${account.email}:::${imapPassword}:::${provider}`);
        })
        .filter((line): line is string => line !== null);
    })
    .filter((line): line is string => line.length > 0);

  const outputLines = category === "valor" && exportMode === "imap" ? Array.from(new Set(lines)) : lines;
  const filename =
    exportMode === "imap"
      ? category === "valor"
        ? "valor-imap.txt"
        : "stellar-costco-imap.txt"
      : category === "hayha"
        ? "hayha-accounts.txt"
        : category === "stellar"
          ? "stellar-accounts.txt"
          : category === "valor"
            ? "valor-accounts.txt"
            : "admin-account-export.txt";

  return finishPullExport(request, authContext.discordId, exportMode === "imap" ? "imap" : "accounts", included, new NextResponse(outputLines.join("\n"), {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Disposition": `attachment; filename=${filename}`,
    },
  }));
}

export { GET as POST };