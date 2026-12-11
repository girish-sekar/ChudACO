import { prisma } from "@chudaco/db";
import { NextResponse } from "next/server";
import { getAdminDiscordIds, getAuthenticatedContext } from "@/lib/api-auth";
import { targetRaffleAccountWhere } from "@/lib/target-raffle";

export async function GET() {
  const context = await getAuthenticatedContext();
  if (!context) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!getAdminDiscordIds().has(context.discordId)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const accounts = await prisma.acoAccount.findMany({
    where: targetRaffleAccountWhere,
    select: {
      id: true,
      label: true,
      botProfileName: true,
      userId: true,
      user: { select: { username: true } },
    },
    orderBy: [{ user: { username: "asc" } }, { accountNumber: "asc" }],
  });
  return NextResponse.json({ data: accounts }, { headers: { "Cache-Control": "no-store" } });
}
