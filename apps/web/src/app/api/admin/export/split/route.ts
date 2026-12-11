import { randomUUID } from "node:crypto";
import JSZip from "jszip";
import { prisma } from "@chudaco/db";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getAdminDiscordIds, getAuthenticatedContext } from "@/lib/api-auth";
import { accountIdFilter } from "@/lib/admin-export";
import { splitTargetAccountsByOwner } from "@/lib/target-account-split";
import { GET as getAccountsTxt } from "@/app/api/admin/export/accounts-txt/route";
import { GET as getShikariExport } from "@/app/api/admin/export/shikari/route";
import { GET as getValorProfiles } from "@/app/api/admin/export/valor-json/route";

export const runtime = "nodejs";

const querySchema = z.object({
  retailers: z.string().trim().min(1),
  accountIds: z.string().trim().optional(),
});

export async function POST(request: NextRequest) {
  const authContext = await getAuthenticatedContext();
  if (!authContext) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!getAdminDiscordIds().has(authContext.discordId)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const parsed = querySchema.safeParse({
    retailers: request.nextUrl.searchParams.get("retailers") ?? undefined,
    accountIds: request.nextUrl.searchParams.get("accountIds") ?? undefined,
  });
  if (!parsed.success) {
    return NextResponse.json({ error: "Select at least one retailer before splitting exports." }, { status: 400 });
  }

  const retailers = Array.from(new Set(
    parsed.data.retailers.split(",").map((value) => value.trim()).filter(Boolean),
  ));
  const accounts = await prisma.acoAccount.findMany({
    where: {
      ...await accountIdFilter(request),
      OR: retailers.flatMap((retailer) => [
        { retailer: { equals: retailer, mode: "insensitive" as const } },
        { retailerLogins: { some: { retailer: { equals: retailer, mode: "insensitive" as const }, enabled: true } } },
      ]),
    },
    select: { id: true, userId: true, accountNumber: true },
  });

  if (accounts.length === 0) {
    return NextResponse.json({ error: "No enabled retailer accounts matched this split." }, { status: 404 });
  }

  const split = splitTargetAccountsByOwner(accounts);
  const zip = new JSZip();

  async function loadExport(path: string, handler: (request: NextRequest) => Promise<Response>) {
    const headers = new Headers(request.headers);
    headers.set("X-Export-Action", randomUUID());
    headers.set("X-Export-Parts", "1");
    const exportRequest = new NextRequest(new URL(path, request.url), { method: "POST", headers });
    const response = await handler(exportRequest);
    if (!response.ok) {
      const payload = await response.json().catch(() => null) as { error?: string; detail?: string } | null;
      throw new Error(payload?.detail
        ? `${payload.error ?? "Split export failed"}: ${payload.detail}`
        : payload?.error ?? "Split export failed");
    }
    return Buffer.from(await response.arrayBuffer());
  }

  const loadSide = async (side: "valor" | "shikari", ids: string[]) => {
    if (ids.length === 0) return;
    const accountFilter = ids.join(",");
    const retailerFilter = encodeURIComponent(retailers.join(","));

    if (side === "valor") {
      zip.file("valor/valor-accounts.txt", await loadExport(
        `/api/admin/export/accounts-txt?category=valor&mode=default&retailers=${retailerFilter}&accountIds=${accountFilter}`,
        getAccountsTxt,
      ));
      zip.file("valor/valor-imap.txt", await loadExport(
        `/api/admin/export/accounts-txt?category=valor&mode=imap&retailers=${retailerFilter}&accountIds=${accountFilter}`,
        getAccountsTxt,
      ));
      zip.file("valor/valor-profiles.json", await loadExport(
        `/api/admin/export/valor-json?retailers=${retailerFilter}&accountIds=${accountFilter}`,
        getValorProfiles,
      ));
    } else {
      zip.file("shikari/shikari-accounts.txt", await loadExport(
        `/api/admin/export/shikari?mode=accounts&retailers=${retailerFilter}&accountIds=${accountFilter}`,
        getShikariExport,
      ));
      zip.file("shikari/shikari-imap.csv", await loadExport(
        `/api/admin/export/shikari?mode=imap&retailers=${retailerFilter}&accountIds=${accountFilter}`,
        getShikariExport,
      ));
      zip.file("shikari/shikari-profiles.csv", await loadExport(
        `/api/admin/export/shikari?mode=profiles&retailers=${retailerFilter}&accountIds=${accountFilter}`,
        getShikariExport,
      ));
    }
  };

  try {
    await loadSide("valor", split.valor.map((account) => account.id));
    await loadSide("shikari", split.shikari.map((account) => account.id));
  } catch (error) {
    return NextResponse.json({
      error: error instanceof Error ? error.message : "Could not generate the split exports.",
    }, { status: 422 });
  }

  const archive = await zip.generateAsync({ type: "arraybuffer", compression: "DEFLATE" });
  return new NextResponse(archive, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": 'attachment; filename="valor-shikari-split.zip"',
      "Cache-Control": "no-store",
    },
  });
}
