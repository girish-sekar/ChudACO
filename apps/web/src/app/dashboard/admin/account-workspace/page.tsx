import { redirect } from "next/navigation";
import { auth } from "@/auth";
import AccountWorkspace from "./ui";

export default async function AccountWorkspacePage() {
  const session = await auth();
  const discordId = session?.user?.discordId;
  if (!discordId) redirect("/login");

  const admins = new Set((process.env.ADMIN_DISCORD_IDS ?? "").split(",").map((value) => value.trim()).filter(Boolean));
  if (!admins.has(discordId)) redirect("/dashboard");

  return <AccountWorkspace />;
}