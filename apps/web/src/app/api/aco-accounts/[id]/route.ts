import { prisma } from "@chudaco/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedContext } from "@/lib/api-auth";
import { encryptImapPassword } from "@/lib/crypto";
import { deleteGoogleSheetRowsForAccount } from "@/lib/google-sheets-relay";
import { upsertGoogleSheetShippingFields } from "@/lib/google-sheets-relay";
import { linkClassicAccountToLibrary } from "@/lib/aco-library";
import { AmazonLoginValidationError, prepareRetailerLogin, retailerLoginSchema, retailerLoginSelect, sanitizeRetailerLogin, type StoredRetailerLogin } from "@/lib/retailer-login";
import {
  countPokemonCenterProfiles,
  getPokemonCenterCapacity,
  isPokemonCenterRetailer,
  lockPokemonCenterCapacity,
} from "@/lib/pokemon-center-capacity";

class PokemonCenterCapacityError extends Error {
  constructor(public readonly capacity: number) {
    super(`Maximum of ${capacity} Pokemon Center profiles reached`);
    this.name = "PokemonCenterCapacityError";
  }
}

const updateAcoAccountSchema = z.object({
  label: z.string().trim().min(1),
  retailer: z.string().trim().min(1),
  email: z.string().trim().email().nullable().optional(),
  emailProvider: z.string().trim().max(120).nullable().optional(),
  onlyOneCheckout: z.boolean().optional(),
  targetRaffleEnabled: z.boolean().optional(),
  billingSameAsShipping: z.boolean().optional(),
  loginEmail: z.string().trim().email(),
  retailerLogins: z
    .array(
      retailerLoginSchema,
    )
    .min(1)
    .optional(),
  shippingName: z.string().trim().max(200).nullable().optional(),
  shippingPhone: z.string().trim().max(50).nullable().optional(),
  shippingAddr: z.string().trim().max(300).nullable().optional(),
  shippingCity: z.string().trim().max(120).nullable().optional(),
  shippingState: z.string().trim().max(120).nullable().optional(),
  shippingZip: z.string().trim().max(30).nullable().optional(),
  billingName: z.string().trim().max(200).nullable().optional(),
  billingPhone: z.string().trim().max(50).nullable().optional(),
  billingAddr: z.string().trim().max(300).nullable().optional(),
  billingCity: z.string().trim().max(120).nullable().optional(),
  billingState: z.string().trim().max(120).nullable().optional(),
  billingZip: z.string().trim().max(30).nullable().optional(),
  imapHost: z.string().trim().min(1).nullable().optional(),
  imapPort: z.number().int().min(1).max(65535).optional(),
  imapSecurity: z.string().trim().min(1).optional(),
  password: z.string().optional(),
  loginPassword: z.string().optional(),
  status: z.enum(["active", "locked", "banned"]),
});

function sanitizeAcoAccount(account: {
  id: string;
  userId: string;
  accountNumber: number;
  botProfileName: string;
  label: string;
  retailer: string;
  email: string | null;
  emailProvider: string | null;
  onlyOneCheckout: boolean;
  targetRaffleEnabled: boolean;
  loginEmail: string | null;
  shippingName: string | null;
  shippingPhone: string | null;
  shippingAddr: string | null;
  shippingCity: string | null;
  shippingState: string | null;
  shippingZip: string | null;
  billingSameAsShipping: boolean;
  billingName: string | null;
  billingPhone: string | null;
  billingAddr: string | null;
  billingCity: string | null;
  billingState: string | null;
  billingZip: string | null;
  status: string;
  imapHost: string | null;
  imapPort: number;
  imapSecurity: string;
  lastSyncAt: Date | null;
  retailerLogins: (StoredRetailerLogin & { id: string })[];
}) {
  return {
    id: account.id,
    userId: account.userId,
    accountNumber: account.accountNumber,
    botProfileName: account.botProfileName,
    label: account.label,
    retailer: account.retailer,
    email: account.email,
    emailProvider: account.emailProvider,
    onlyOneCheckout: account.onlyOneCheckout,
    targetRaffleEnabled: account.targetRaffleEnabled,
    loginEmail: account.loginEmail,
    shippingName: account.shippingName,
    shippingPhone: account.shippingPhone,
    shippingAddr: account.shippingAddr,
    shippingCity: account.shippingCity,
    shippingState: account.shippingState,
    shippingZip: account.shippingZip,
    billingSameAsShipping: account.billingSameAsShipping,
    billingName: account.billingName,
    billingPhone: account.billingPhone,
    billingAddr: account.billingAddr,
    billingCity: account.billingCity,
    billingState: account.billingState,
    billingZip: account.billingZip,
    status: account.status,
    imapHost: account.imapHost,
    imapPort: account.imapPort,
    imapSecurity: account.imapSecurity,
    lastSyncAt: account.lastSyncAt,
    retailerLogins: account.retailerLogins.map(sanitizeRetailerLogin),
  };
}

type RouteParams = {
  params: {
    id: string;
  };
};

async function handleUpdate(request: Request, context: RouteParams) {
  const authContext = await getAuthenticatedContext();
  if (!authContext) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = updateAcoAccountSchema.safeParse(body);

  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid request body", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const existing = await prisma.acoAccount.findFirst({
    where: { id: context.params.id, userId: authContext.userId },
    select: { id: true, targetRaffleEnabled: true, retailerLogins: { select: { retailer: true } } },
  });

  if (!existing) {
    return NextResponse.json({ error: "Account not found" }, { status: 404 });
  }

  const hasTarget = (parsed.data.retailerLogins ?? (existing.retailerLogins.length
    ? existing.retailerLogins : [{ retailer: parsed.data.retailer }]))
    .some((login) => login.retailer.toLowerCase() === "target");
  if (parsed.data.targetRaffleEnabled && !hasTarget) {
    return NextResponse.json({ error: "Add a Target retailer login before enabling raffle use." }, { status: 400 });
  }

  const nextData: {
    label: string;
    retailer: string;
    email: string | null;
    emailProvider: string | null;
    onlyOneCheckout: boolean;
    targetRaffleEnabled: boolean;
    loginEmail: string;
    shippingName: string | null;
    shippingPhone: string | null;
    shippingAddr: string | null;
    shippingCity: string | null;
    shippingState: string | null;
    shippingZip: string | null;
    billingSameAsShipping: boolean;
    billingName: string | null;
    billingPhone: string | null;
    billingAddr: string | null;
    billingCity: string | null;
    billingState: string | null;
    billingZip: string | null;
    imapHost: string | null;
    imapPort: number;
    imapSecurity: string;
    status: "active" | "locked" | "banned";
    encryptedPassword?: string | null;
    encryptionIv?: string | null;
    encryptedLoginPassword?: string | null;
    loginPasswordIv?: string | null;
  } = {
    billingSameAsShipping: parsed.data.billingSameAsShipping ?? true,
    label: parsed.data.label,
    retailer: parsed.data.retailer,
    email: parsed.data.email ?? null,
    emailProvider: parsed.data.emailProvider ?? null,
    onlyOneCheckout: parsed.data.onlyOneCheckout ?? true,
    targetRaffleEnabled: hasTarget && (parsed.data.targetRaffleEnabled ?? existing.targetRaffleEnabled),
    loginEmail: parsed.data.loginEmail,
    shippingName: parsed.data.shippingName ?? null,
    shippingPhone: parsed.data.shippingPhone ?? null,
    shippingAddr: parsed.data.shippingAddr ?? null,
    shippingCity: parsed.data.shippingCity ?? null,
    shippingState: parsed.data.shippingState ?? null,
    shippingZip: parsed.data.shippingZip ?? null,
    billingName: (parsed.data.billingSameAsShipping ?? true) ? null : (parsed.data.billingName ?? null),
    billingPhone: (parsed.data.billingSameAsShipping ?? true) ? null : (parsed.data.billingPhone ?? null),
    billingAddr: (parsed.data.billingSameAsShipping ?? true) ? null : (parsed.data.billingAddr ?? null),
    billingCity: (parsed.data.billingSameAsShipping ?? true) ? null : (parsed.data.billingCity ?? null),
    billingState: (parsed.data.billingSameAsShipping ?? true) ? null : (parsed.data.billingState ?? null),
    billingZip: (parsed.data.billingSameAsShipping ?? true) ? null : (parsed.data.billingZip ?? null),
    imapHost: parsed.data.imapHost ?? null,
    imapPort: parsed.data.imapPort ?? 993,
    imapSecurity: parsed.data.imapSecurity ?? "SSL/TLS",
    status: parsed.data.status,
  };

  if (parsed.data.password && parsed.data.password.trim().length > 0) {
    const encryptedImapPassword = encryptImapPassword(parsed.data.password);
    nextData.encryptedPassword = encryptedImapPassword.encryptedPassword;
    nextData.encryptionIv = encryptedImapPassword.encryptionIv;
  }

  if (parsed.data.loginPassword && parsed.data.loginPassword.trim().length > 0) {
    const encryptedLoginPassword = encryptImapPassword(parsed.data.loginPassword);
    nextData.encryptedLoginPassword = encryptedLoginPassword.encryptedPassword;
    nextData.loginPasswordIv = encryptedLoginPassword.encryptionIv;
  }

  let account;

  if (parsed.data.retailerLogins && parsed.data.retailerLogins.length > 0) {
    const requestedLogins = parsed.data.retailerLogins;
    const existingLogins = await prisma.acoRetailerLogin.findMany({
      where: { acoAccountId: context.params.id },
      orderBy: { createdAt: "asc" },
    });

    let mergedRetailerLogins;
    try {
      mergedRetailerLogins = requestedLogins.map((entry, index) => {
        const existing =
          existingLogins.find((login) => login.id === entry.id && login.retailer.toLowerCase() === entry.retailer.toLowerCase()) ??
          existingLogins.find(
            (el) => el.retailer.toLowerCase() === entry.retailer.toLowerCase() && el.loginEmail.toLowerCase() === entry.loginEmail.toLowerCase()
          ) ??
          (requestedLogins.filter((login) => login.retailer.toLowerCase() === entry.retailer.toLowerCase()).length === 1
            ? existingLogins.find((el) => el.retailer.toLowerCase() === entry.retailer.toLowerCase()) : undefined) ??
          (entry.retailer.toLowerCase() !== "amazon" && existingLogins[index]?.retailer.toLowerCase() !== "amazon"
            ? existingLogins[index] : undefined);
        return prepareRetailerLogin(entry, existing);
      });
    } catch (error) {
      if (error instanceof AmazonLoginValidationError) {
        return NextResponse.json({ error: error.message }, { status: 400 });
      }
      throw error;
    }

    const primary = mergedRetailerLogins[0];
    const requestedPokemonCenterProfiles = mergedRetailerLogins.filter((login) =>
      isPokemonCenterRetailer(login.retailer),
    ).length;
    nextData.retailer = primary.retailer;
    nextData.loginEmail = primary.loginEmail;
    nextData.encryptedLoginPassword = primary.encryptedLoginPassword;
    nextData.loginPasswordIv = primary.loginPasswordIv;

    try {
      account = await prisma.$transaction(async (tx) => {
        if (requestedPokemonCenterProfiles > 0) {
          await lockPokemonCenterCapacity(tx);
          const currentProfiles = await countPokemonCenterProfiles(tx, context.params.id);
          const { managedProfileLimit } = getPokemonCenterCapacity();
          if (currentProfiles + requestedPokemonCenterProfiles > managedProfileLimit) {
            throw new PokemonCenterCapacityError(managedProfileLimit);
          }
        }

        await tx.acoRetailerLogin.deleteMany({ where: { acoAccountId: context.params.id } });
        await tx.acoRetailerLogin.createMany({
          data: mergedRetailerLogins.map((entry) => ({
            ...entry,
            acoAccountId: context.params.id,
          })),
        });

        return tx.acoAccount.update({
        where: { id: context.params.id },
        data: nextData,
        select: {
          id: true,
          userId: true,
          accountNumber: true,
          botProfileName: true,
          label: true,
          retailer: true,
          email: true,
          emailProvider: true,
          onlyOneCheckout: true,
          targetRaffleEnabled: true,
          loginEmail: true,
          shippingName: true,
          shippingPhone: true,
          shippingAddr: true,
          shippingCity: true,
          shippingState: true,
          shippingZip: true,
          billingSameAsShipping: true,
          billingName: true,
          billingPhone: true,
          billingAddr: true,
          billingCity: true,
          billingState: true,
          billingZip: true,
          status: true,
          imapHost: true,
          imapPort: true,
          imapSecurity: true,
          lastSyncAt: true,
          retailerLogins: {
            select: retailerLoginSelect,
            orderBy: { retailer: "asc" },
          },
        },
        });
      });
    } catch (error) {
      if (error instanceof PokemonCenterCapacityError) {
        return NextResponse.json(
          {
            error: "Pokemon Center profile capacity reached",
            detail: `The platform can support ${error.capacity} Pokemon Center profiles managed through this website.`,
          },
          { status: 409 },
        );
      }
      throw error;
    }
  } else {
    const addsLegacyPokemonCenterProfile =
      existing.retailerLogins.length === 0 && isPokemonCenterRetailer(parsed.data.retailer);

    try {
      account = await prisma.$transaction(async (tx) => {
        if (addsLegacyPokemonCenterProfile) {
          await lockPokemonCenterCapacity(tx);
          const currentProfiles = await countPokemonCenterProfiles(tx, context.params.id);
          const { managedProfileLimit } = getPokemonCenterCapacity();
          if (currentProfiles + 1 > managedProfileLimit) {
            throw new PokemonCenterCapacityError(managedProfileLimit);
          }
        }

        return tx.acoAccount.update({
          where: { id: context.params.id },
          data: nextData,
          select: {
        id: true,
        userId: true,
        accountNumber: true,
        botProfileName: true,
        label: true,
        retailer: true,
        email: true,
        emailProvider: true,
        onlyOneCheckout: true,
        targetRaffleEnabled: true,
        loginEmail: true,
        shippingName: true,
        shippingPhone: true,
        shippingAddr: true,
        shippingCity: true,
        shippingState: true,
        shippingZip: true,
        billingSameAsShipping: true,
        billingName: true,
        billingPhone: true,
        billingAddr: true,
        billingCity: true,
        billingState: true,
        billingZip: true,
        status: true,
        imapHost: true,
        imapPort: true,
        imapSecurity: true,
        encryptedPassword: true,
        lastSyncAt: true,
        retailerLogins: {
          select: retailerLoginSelect,
          orderBy: { retailer: "asc" },
        },
          },
        });
      });
    } catch (error) {
      if (error instanceof PokemonCenterCapacityError) {
        return NextResponse.json(
          {
            error: "Pokemon Center profile capacity reached",
            detail: `The platform can support ${error.capacity} Pokemon Center profiles managed through this website.`,
          },
          { status: 409 },
        );
      }
      throw error;
    }
  }

  let syncWarning: string | null = null;

  try {
    await upsertGoogleSheetShippingFields({
      accountId: account.id,
      botProfileName: account.botProfileName,
      email: account.email,
      loginEmail: account.loginEmail,
      onlyOneCheckout: account.onlyOneCheckout,
      shippingName: account.shippingName,
      shippingPhone: account.shippingPhone,
      shippingAddr: account.shippingAddr,
      shippingCity: account.shippingCity,
      shippingState: account.shippingState,
      shippingZip: account.shippingZip,
      billingSameAsShipping: account.billingSameAsShipping,
      billingName: account.billingName,
      billingPhone: account.billingPhone,
      billingAddr: account.billingAddr,
      billingCity: account.billingCity,
      billingState: account.billingState,
      billingZip: account.billingZip,
    });
  } catch (error: unknown) {
    syncWarning =
      error instanceof Error
        ? `Account updated, but Google Sheets sync failed: ${error.message}`
        : "Account updated, but Google Sheets sync failed.";
  }

  const libraryWarning = await linkClassicAccountToLibrary(account.id);
  if (libraryWarning) syncWarning = [syncWarning, libraryWarning].filter(Boolean).join(" ");

  return NextResponse.json({ data: sanitizeAcoAccount(account), warning: syncWarning });
}

export async function PUT(request: Request, context: RouteParams) {
  return handleUpdate(request, context);
}

export async function PATCH(request: Request, context: RouteParams) {
  return handleUpdate(request, context);
}

export async function DELETE(_request: Request, context: RouteParams) {
  const authContext = await getAuthenticatedContext();
  if (!authContext) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const existing = await prisma.acoAccount.findFirst({
    where: { id: context.params.id, userId: authContext.userId },
    select: { id: true },
  });

  if (!existing) {
    return NextResponse.json({ error: "Account not found" }, { status: 404 });
  }

  try {
    await deleteGoogleSheetRowsForAccount(existing.id);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown Google Sheets error";
    return NextResponse.json(
      {
        error: "Failed to delete account row in Google Sheets",
        detail: message,
      },
      { status: 502 },
    );
  }

  await prisma.$transaction([
    prisma.acoRetailerCard.deleteMany({ where: { acoAccountId: context.params.id } }),
    prisma.cardOnFile.deleteMany({ where: { acoAccountId: context.params.id } }),
    prisma.acoAccount.delete({ where: { id: context.params.id } }),
  ]);

  return NextResponse.json({ success: true });
}