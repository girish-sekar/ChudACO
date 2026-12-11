import { prisma } from "@chudaco/db";
import type { NextRequest } from "next/server";
import { isPremium } from "@/lib/premium";

export async function accountIdFilter(request: NextRequest): Promise<{ id: { in: string[] } } | Record<string, never>> {
  const ids = Array.from(new Set(
    (request.nextUrl.searchParams.get("accountIds") ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean),
  ));
  if (request.nextUrl.searchParams.get("premiumOnly") !== "true") {
    return ids.length ? { id: { in: ids } } : {};
  }

  const accounts = await prisma.acoAccount.findMany({
    where: {
      ...(ids.length ? { id: { in: ids } } : {}),
      imapConfig: {
        is: {
          AND: [
            { email: { not: "", mode: "insensitive" } },
            { email: { not: "little.chud@icloud.com", mode: "insensitive" } },
          ],
        },
      },
    },
    select: { id: true, user: { select: { discordId: true } } },
  });
  const premiumUsers = new Set<string>();
  const discordIds = Array.from(new Set(accounts.map((account) => account.user.discordId)));
  for (const discordId of discordIds) {
    if (await isPremium(discordId)) premiumUsers.add(discordId);
  }

  return { id: { in: accounts.filter((account) => premiumUsers.has(account.user.discordId)).map((account) => account.id) } };
}
