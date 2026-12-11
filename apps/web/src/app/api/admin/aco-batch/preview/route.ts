import { NextResponse } from "next/server";
import { getAdminDiscordIds, getAuthenticatedContext } from "@/lib/api-auth";
import { parseAcoBatchWorkbook, validateAcoBatchLinks } from "@/lib/aco-batch-workbook";

export const runtime = "nodejs";

const MAX_FILE_BYTES = 20 * 1024 * 1024;

export async function POST(request: Request) {
  const authContext = await getAuthenticatedContext();
  if (!authContext) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!getAdminDiscordIds().has(authContext.discordId)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: "Upload the four-sheet ACO linking workbook." }, { status: 400 });
  }

  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return NextResponse.json({ error: "Choose an .xlsx workbook first." }, { status: 400 });
  }
  if (file.size > MAX_FILE_BYTES) {
    return NextResponse.json({ error: "The workbook exceeds the 20 MB limit." }, { status: 413 });
  }

  try {
    const workbook = await parseAcoBatchWorkbook(await file.arrayBuffer());
    return NextResponse.json({
      workbook,
      linkIssues: validateAcoBatchLinks(workbook),
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({
      error: error instanceof Error ? error.message : "Could not read the workbook.",
    }, { status: 400 });
  }
}