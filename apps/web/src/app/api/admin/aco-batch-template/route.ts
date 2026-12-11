import { NextResponse } from "next/server";
import { getAdminDiscordIds, getAuthenticatedContext } from "@/lib/api-auth";
import { generateAcoBatchTemplate } from "@/lib/aco-batch-template";

export const runtime = "nodejs";

export async function GET() {
  const authContext = await getAuthenticatedContext();
  if (!authContext) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!getAdminDiscordIds().has(authContext.discordId)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const workbook = await generateAcoBatchTemplate();
  const body = new ArrayBuffer(workbook.byteLength);
  new Uint8Array(body).set(workbook);
  return new NextResponse(body, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="aco-valor-shikari-linking-template.xlsx"',
      "Cache-Control": "no-store",
    },
  });
}