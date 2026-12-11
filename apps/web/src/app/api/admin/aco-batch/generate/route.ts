import JSZip from "jszip";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminDiscordIds, getAuthenticatedContext } from "@/lib/api-auth";
import { generateAcoBatchFiles } from "@/lib/aco-batch-generate";
import type { AcoBatchWorkbook } from "@/lib/aco-batch-workbook";

export const runtime = "nodejs";

const outputKinds = ["valor", "shikari", "valor-imap", "shikari-imap", "valor-accounts", "shikari-accounts"] as const;
const requestSchema = z.object({
  workbook: z.object({
    imapInfo: z.array(z.record(z.string(), z.string())).max(1000),
    accounts: z.array(z.record(z.string(), z.string())).min(1).max(1000),
    shippingInfo: z.array(z.record(z.string(), z.string())).max(1000),
    billingInfo: z.array(z.record(z.string(), z.string())).max(1000),
  }),
  outputs: z.array(z.enum(outputKinds)).min(1),
});

export async function POST(request: Request) {
  const authContext = await getAuthenticatedContext();
  if (!authContext) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!getAdminDiscordIds().has(authContext.discordId)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > 20 * 1024 * 1024) {
    return NextResponse.json({ error: "The reviewed workbook data exceeds the 20 MB limit." }, { status: 413 });
  }

  const payload = requestSchema.safeParse(await request.json().catch(() => null));
  if (!payload.success) return NextResponse.json({ error: "Invalid workbook or output selection." }, { status: 400 });

  try {
    const workbook = payload.data.workbook as AcoBatchWorkbook;
    const selectedOutputs = Array.from(new Set(payload.data.outputs));
    const zip = new JSZip();

    if (selectedOutputs.some((output) => output === "valor" || output === "shikari")) {
      const profiles = generateAcoBatchFiles.profiles(workbook);
      for (const output of selectedOutputs) {
        if (output !== "valor" && output !== "shikari") continue;
        const result = generateAcoBatchFiles.profileOutput(profiles, output);
        if (result.issues.length) {
          return NextResponse.json({ error: result.issues[0] }, { status: 400 });
        }
        zip.file(result.filename, result.content);
      }
    }

    if (selectedOutputs.includes("shikari-imap")) {
      const result = generateAcoBatchFiles.imapOutput(workbook);
      if (result.error) return NextResponse.json({ error: result.error }, { status: 400 });
      zip.file("shikari-imap.csv", result.content);
    }
    if (selectedOutputs.includes("valor-imap")) {
      const result = generateAcoBatchFiles.valorImapOutput(workbook);
      if (result.error) return NextResponse.json({ error: result.error }, { status: 400 });
      zip.file("valor-imap.txt", result.content);
    }
    if (selectedOutputs.includes("valor-accounts")) {
      const result = generateAcoBatchFiles.accountOutput(workbook);
      if (result.error) return NextResponse.json({ error: result.error }, { status: 400 });
      zip.file("valor-accounts.txt", result.content);
    }
    if (selectedOutputs.includes("shikari-accounts")) {
      const result = generateAcoBatchFiles.accountOutput(workbook);
      if (result.error) return NextResponse.json({ error: result.error }, { status: 400 });
      zip.file("shikari-accounts.txt", result.content);
    }

    const archive = await zip.generateAsync({ type: "arraybuffer", compression: "DEFLATE" });
    return new NextResponse(archive, {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": 'attachment; filename="aco-generated-files.zip"',
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return NextResponse.json({
      error: error instanceof Error ? error.message : "Could not generate the selected files.",
    }, { status: 400 });
  }
}