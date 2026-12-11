"use client";

import { useState, type FormEvent } from "react";
import useSWR from "swr";
import { fetchJson } from "@/lib/dashboard";

type RaffleAccount = {
  id: string;
  label: string;
  botProfileName: string;
  userId: string;
  user: { username: string };
};

const inputClass = "rounded-md border border-[#2C2D3A] bg-[#101014] px-3 py-2 text-sm text-[#F2F1F6]";

export function TargetRaffleExport() {
  const { data, error, isLoading, mutate } = useSWR<{ data: RaffleAccount[] }>("/api/admin/target-raffle", fetchJson);
  const [userId, setUserId] = useState("");
  const [search, setSearch] = useState("");
  const [emails, setEmails] = useState<Record<string, string>>({});
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const accounts = data?.data ?? [];
  const users = Array.from(new Map(accounts.map((account) => [account.userId, account.user.username])));
  const visible = accounts.filter((account) => (!userId || account.userId === userId)
    && `${account.label} ${account.botProfileName} ${account.user.username}`.toLowerCase().includes(search.trim().toLowerCase()));
  const selectedIds = Object.keys(emails);

  async function exportProfiles(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setExporting(true);
    setExportError(null);
    try {
      const response = await fetch("/api/admin/export/shikari?mode=profiles&raffle=true", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Export-Action": crypto.randomUUID() },
        body: JSON.stringify({ profiles: Object.entries(emails).map(([accountId, email]) => ({ accountId, email })) }),
      });
      if (!response.ok) {
        const payload = await response.json();
        throw new Error(payload.error ?? "Unable to export Target raffle profiles.");
      }
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "shikari-target-raffle-profiles.csv";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (error) {
      setExportError(error instanceof Error ? error.message : "Unable to export Target raffle profiles.");
    } finally {
      setExporting(false);
    }
  }

  return (
    <section aria-labelledby="target-raffle-heading" className="space-y-3 rounded-lg border border-[#2C2D3A] p-4">
      <h2 id="target-raffle-heading" className="font-heading text-xl font-semibold">Target raffle wins</h2>
      <p className="text-sm text-[#9C9AAE]">Select opted-in account profiles and supply a Target email for each. Shipping, billing, and payment details come from the selected account&apos;s Target setup; saved emails are not changed.</p>
      {error ? <p role="alert" className="text-sm text-[#FF5D5D]">Unable to load raffle-enabled profiles.</p> : null}
      {isLoading ? <p role="status" className="text-sm text-[#9C9AAE]">Loading raffle-enabled profiles...</p> : null}
      <form onSubmit={(event) => void exportProfiles(event)} className="space-y-3">
        <fieldset disabled={exporting || isLoading || !!error} className="space-y-3">
          <div className="flex flex-wrap items-end gap-3">
            <label className="grid gap-1 text-sm">Filter by user
              <select className={inputClass} value={userId} onChange={(event) => setUserId(event.target.value)}>
                <option value="">All users</option>
                {users.map(([id, username]) => <option key={id} value={id}>{username}</option>)}
              </select>
            </label>
            <label className="grid gap-1 text-sm">Search profiles
              <input type="search" className={inputClass} value={search} onChange={(event) => setSearch(event.target.value)} />
            </label>
          </div>
          <div className="max-h-64 space-y-2 overflow-auto">
            {visible.map((account) => (
              <label key={account.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={Object.hasOwn(emails, account.id)} onChange={(event) => {
                  const checked = event.target.checked;
                  setEmails((current) => {
                    const next = { ...current };
                    if (checked) next[account.id] = "";
                    else delete next[account.id];
                    return next;
                  });
                }} />
                {account.user.username} / {account.botProfileName} / {account.label}
              </label>
            ))}
            {!isLoading && !error && !visible.length ? <p className="text-sm text-[#9C9AAE]">No raffle-enabled profiles match.</p> : null}
          </div>
          {selectedIds.length ? (
            <div className="space-y-3 border-t border-[#2C2D3A] pt-3">
              <p className="text-sm">{selectedIds.length} selected (including profiles hidden by filters)</p>
              {selectedIds.map((id) => (
                <label key={id} className="grid gap-1 text-sm">
                  Target email for {accounts.find((account) => account.id === id)?.botProfileName ?? id}
                  <input type="email" required autoComplete="off" className={inputClass} value={emails[id]}
                    onChange={(event) => setEmails((current) => ({ ...current, [id]: event.target.value }))} />
                </label>
              ))}
            </div>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={!selectedIds.length} className={`${inputClass} disabled:opacity-50`}>
              {exporting ? "Exporting..." : "Download raffle Shikari profiles (CSV)"}
            </button>
            <button type="button" onClick={() => setEmails({})} className={inputClass}>Clear selection</button>
          </div>
        </fieldset>
      </form>
      <button type="button" disabled={exporting} onClick={() => { void mutate(); }} className="text-sm text-[#9C9AAE] hover:text-white">Refresh profiles</button>
      {exportError ? <p role="alert" className="text-sm text-[#FF5D5D]">{exportError}</p> : null}
    </section>
  );
}
