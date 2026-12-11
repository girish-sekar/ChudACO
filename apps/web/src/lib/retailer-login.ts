import { decrypt, getImapEncryptionKeyFromEnv } from "@chudaco/db";
import { z } from "zod";
import { encryptImapPassword } from "@/lib/crypto";

export const retailerLoginSchema = z.object({
  id: z.string().min(1).optional(),
  retailer: z.string().trim().min(1),
  loginEmail: z.string().trim().email(),
  loginPassword: z.string().optional(),
  enabled: z.boolean().optional(),
  region: z.string().trim().min(1).max(80).optional(),
  accountType: z.enum(["business", "personal"]).optional(),
  authenticatorKey: z.string().trim().max(500).optional(),
  cvv: z.string().trim().regex(/^(?:\d{3,4})?$/, "CVV must be 3 or 4 digits").nullable().optional(),
});

export const retailerLoginSelect = {
  id: true,
  retailer: true,
  loginEmail: true,
  enabled: true,
  region: true,
  accountType: true,
  encryptedLoginPassword: true,
  loginPasswordIv: true,
  encryptedAuthenticatorKey: true,
  authenticatorKeyIv: true,
  encryptedCvv: true,
  cvvIv: true,
} as const;

export type StoredRetailerLogin = {
  id?: string;
  retailer: string;
  loginEmail: string;
  enabled: boolean;
  region: string;
  accountType: string;
  encryptedLoginPassword: string | null;
  loginPasswordIv: string | null;
  encryptedAuthenticatorKey: string | null;
  authenticatorKeyIv: string | null;
  encryptedCvv: string | null;
  cvvIv: string | null;
};

export class AmazonLoginValidationError extends Error {}

export function prepareRetailerLogin(input: z.infer<typeof retailerLoginSchema>, existing?: StoredRetailerLogin) {
  const isAmazon = input.retailer.toLowerCase() === "amazon";
  const previous = existing?.retailer.toLowerCase() === input.retailer.toLowerCase() ? existing : undefined;
  if (isAmazon && !input.loginPassword?.trim() && !(previous?.encryptedLoginPassword && previous.loginPasswordIv)) {
    throw new AmazonLoginValidationError("Amazon requires a login password.");
  }
  if (isAmazon && !input.authenticatorKey?.trim() && !(previous?.encryptedAuthenticatorKey && previous.authenticatorKeyIv)) {
    throw new AmazonLoginValidationError("Amazon requires a 2FA authenticator key.");
  }

  const password = input.loginPassword?.trim() ? encryptImapPassword(input.loginPassword) : null;
  const key = isAmazon && input.authenticatorKey?.trim() ? encryptImapPassword(input.authenticatorKey) : null;
  const cvv = isAmazon && input.cvv ? encryptImapPassword(input.cvv) : null;
  const keepCvv = isAmazon && input.cvv !== null;
  return {
    retailer: input.retailer,
    loginEmail: input.loginEmail,
    enabled: input.enabled ?? existing?.enabled ?? true,
    encryptedLoginPassword: password?.encryptedPassword ?? existing?.encryptedLoginPassword ?? null,
    loginPasswordIv: password?.encryptionIv ?? existing?.loginPasswordIv ?? null,
    region: isAmazon ? input.region ?? previous?.region ?? "USA" : "USA",
    accountType: isAmazon ? input.accountType ?? previous?.accountType ?? "personal" : "personal",
    encryptedAuthenticatorKey: isAmazon ? key?.encryptedPassword ?? previous?.encryptedAuthenticatorKey ?? null : null,
    authenticatorKeyIv: isAmazon ? key?.encryptionIv ?? previous?.authenticatorKeyIv ?? null : null,
    encryptedCvv: keepCvv ? cvv?.encryptedPassword ?? previous?.encryptedCvv ?? null : null,
    cvvIv: keepCvv ? cvv?.encryptionIv ?? previous?.cvvIv ?? null : null,
  };
}

export function sanitizeRetailerLogin(login: StoredRetailerLogin & { id: string }) {
  return {
    id: login.id,
    retailer: login.retailer,
    loginEmail: login.loginEmail,
    enabled: login.enabled,
    region: login.region,
    accountType: login.accountType,
    loginPasswordSet: Boolean(login.encryptedLoginPassword && login.loginPasswordIv),
    authenticatorKeySet: Boolean(login.encryptedAuthenticatorKey && login.authenticatorKeyIv),
    cvvSet: Boolean(login.encryptedCvv && login.cvvIv),
  };
}

export function decryptRetailerSecret(value: string | null, iv: string | null): string {
  if (!value || !iv) throw new Error("Missing retailer credential");
  const [ciphertext, authTag] = value.split(":");
  if (!ciphertext || !authTag) throw new Error("Invalid encrypted retailer credential");
  return decrypt(ciphertext, iv, authTag, getImapEncryptionKeyFromEnv());
}
