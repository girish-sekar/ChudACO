"use client";

import { useMemo, useRef, useState } from "react";
import { ArrowLeft, Download, FileUp, X } from "lucide-react";
import type {
  AcoBatchBilling,
  AcoBatchShipping,
  AcoBatchWorkbook,
} from "@/lib/aco-batch-workbook";

type PreviewPayload = { workbook: AcoBatchWorkbook; linkIssues: string[] };
type OutputKind = "valor" | "shikari" | "valor-imap" | "shikari-imap" | "valor-accounts" | "shikari-accounts";

const outputs: Array<{ value: OutputKind; label: string }> = [
  { value: "valor", label: "Valor profiles (JSON)" },
  { value: "shikari", label: "Shikari profiles (CSV)" },
  { value: "valor-imap", label: "Valor IMAP (TXT)" },
  { value: "shikari-imap", label: "Shikari IMAP (CSV)" },
  { value: "valor-accounts", label: "Valor accounts (TXT)" },
  { value: "shikari-accounts", label: "Shikari accounts (TXT)" },
];

function Field({
  label,
  value,
  onChange,
  secret = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  secret?: boolean;
}) {
  return (
    <label className="grid min-w-0 gap-1 text-[11px] font-medium text-[#9C9AAE]">
      <span>{label}</span>
      <input
        type={secret ? "password" : "text"}
        value={value}
        autoComplete={secret ? "new-password" : "off"}
        onChange={(event) => onChange(event.target.value)}
        className="min-w-0 rounded border border-[#393B46] bg-[#101014] px-2 py-1.5 text-xs text-[#F2F1F6] outline-none focus:border-[#2F5BFF]"
      />
    </label>
  );
}

function addressText(record: AcoBatchShipping | AcoBatchBilling | undefined): string {
  if (!record) return "Address not linked";
  return [record.address_line_1, record.address_line_2, [record.city, record.state_province, record.postal_code].filter(Boolean).join(", "), record.country]
    .filter(Boolean)
    .join(" · ");
}

export default function AccountWorkspace() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<PreviewPayload | null>(null);
  const [selectedOutputs, setSelectedOutputs] = useState<OutputKind[]>(["valor"]);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const workbook = preview?.workbook ?? null;
  const groups = useMemo(
    () => Array.from(new Set(workbook?.accounts.map((account) => account.card_group_id).filter(Boolean) ?? [])).sort(),
    [workbook],
  );
  const billingOptions = useMemo(
    () => Array.from(new Map(workbook?.billingInfo.filter((row) => row.billing_id).map((row) => [row.billing_id, row]) ?? []).values()),
    [workbook],
  );
  const currentLinkIssues = useMemo(() => {
    if (!workbook) return [];
    const imapIds = new Set(workbook.imapInfo.map((row) => row.imap_id));
    const shippingIds = new Set(workbook.shippingInfo.map((row) => row.shipping_id));
    const billingIds = new Set(workbook.billingInfo.map((row) => row.billing_id));
    return workbook.accounts.flatMap((account) => [
      !account.imap_id || !imapIds.has(account.imap_id) ? `${account.account_id}: IMAP link is not found.` : null,
      !account.shipping_id || !shippingIds.has(account.shipping_id) ? `${account.account_id}: shipping link is not found.` : null,
      account.billing_id && !billingIds.has(account.billing_id) ? `${account.account_id}: billing link is not found.` : null,
      !workbook.billingInfo.some((row) => row.card_group_id === account.card_group_id) ? `${account.account_id}: card group is not found in Billing Info.` : null,
      account.card_group_id && workbook.billingInfo.some((row) => row.card_group_id === account.card_group_id && row.billing_id !== account.billing_id)
        ? `${account.account_id}: billing ID and card group do not match.`
        : null,
    ].filter((issue): issue is string => issue !== null));
  }, [workbook]);

  function updateWorkbook<K extends keyof AcoBatchWorkbook>(section: K, index: number, patch: Partial<AcoBatchWorkbook[K][number]>) {
    setPreview((current) => current ? {
      ...current,
      workbook: {
        ...current.workbook,
        [section]: current.workbook[section].map((row, rowIndex) => rowIndex === index ? { ...row, ...patch } : row),
      },
    } : current);
    setStatus(null);
  }

  async function loadWorkbook() {
    if (!file) {
      setError("Choose the completed ACO workbook first.");
      return;
    }
    setLoadingPreview(true);
    setError(null);
    setStatus(null);
    try {
      const body = new FormData();
      body.set("file", file);
      const response = await fetch("/api/admin/aco-batch/preview", { method: "POST", credentials: "include", body });
      const payload = await response.json() as PreviewPayload & { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Could not read the workbook.");
      setPreview(payload);
      setReviewOpen(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not read the workbook.");
    } finally {
      setLoadingPreview(false);
    }
  }

  function toggleOutput(value: OutputKind) {
    setSelectedOutputs((current) => current.includes(value)
      ? current.filter((entry) => entry !== value)
      : [...current, value]);
  }

  async function generateFiles() {
    if (!workbook || selectedOutputs.length === 0) return;
    setGenerating(true);
    setError(null);
    setStatus(null);
    try {
      const response = await fetch("/api/admin/aco-batch/generate", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workbook, outputs: selectedOutputs }),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => null) as { error?: string } | null;
        throw new Error(payload?.error ?? "Could not generate the selected files.");
      }
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = "aco-generated-files.zip";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(objectUrl);
      setStatus("Generated files downloaded. Workbook data was not saved.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not generate the selected files.");
    } finally {
      setGenerating(false);
    }
  }

  const linkedImap = (id: string) => workbook?.imapInfo.find((row) => row.imap_id === id);
  const linkedShipping = (id: string) => workbook?.shippingInfo.find((row) => row.shipping_id === id);
  const linkedBilling = (id: string) => workbook?.billingInfo.find((row) => row.billing_id === id);

  return (
    <main className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <a href="/dashboard/admin" className="mb-3 inline-flex items-center gap-1.5 text-xs text-[#9C9AAE] hover:text-white"><ArrowLeft size={14} />Admin</a>
          <h1 className="font-heading text-3xl font-bold">Account linking board</h1>
          <p className="mt-1 max-w-3xl text-sm text-[#9C9AAE]">Review workbook relationships, edit imported fields, link card groups, and generate selected files. Uploaded data is processed in memory and not saved.</p>
        </div>
      </header>

      <section className="max-w-3xl border-y border-[#2C2D3A] py-5">
        <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
          <label className="grid gap-2 text-sm text-[#9C9AAE]" htmlFor="aco-workbook">
            Four-sheet Excel workbook
            <input
              ref={inputRef}
              id="aco-workbook"
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={(event) => { setFile(event.target.files?.[0] ?? null); setError(null); setStatus(null); }}
              className="w-full rounded-md border border-[#2C2D3A] bg-[#101014] px-3 py-2 text-sm text-[#F2F1F6] file:mr-3 file:rounded file:border-0 file:bg-[#2F5BFF] file:px-3 file:py-1 file:text-sm file:text-white"
            />
          </label>
          <button type="button" onClick={() => void loadWorkbook()} disabled={!file || loadingPreview} className="inline-flex items-center justify-center gap-2 rounded-md bg-[#2F5BFF] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
            <FileUp size={16} aria-hidden="true" />{loadingPreview ? "Reading workbook..." : "Review workbook"}
          </button>
        </div>
        {preview ? <p className="mt-3 text-xs text-[#9C9AAE]">Loaded {preview.workbook.accounts.length} retailer accounts. <button type="button" onClick={() => setReviewOpen(true)} className="font-semibold text-[#A9B5FF] hover:text-white">Open review board</button></p> : null}
        {status ? <p role="status" className="mt-3 text-sm text-emerald-300">{status}</p> : null}
        {error ? <p role="alert" className="mt-3 text-sm text-red-400">{error}</p> : null}
      </section>

      {reviewOpen && workbook ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-2 sm:p-5" onMouseDown={(event) => { if (event.target === event.currentTarget) setReviewOpen(false); }}>
          <section role="dialog" aria-modal="true" aria-labelledby="aco-review-title" className="flex max-h-[96vh] w-full max-w-7xl flex-col overflow-hidden rounded-lg border border-[#393B46] bg-[#121319] shadow-2xl">
            <header className="flex shrink-0 items-start justify-between gap-4 border-b border-[#2C2D3A] px-4 py-3 sm:px-6">
              <div>
                <h2 id="aco-review-title" className="font-heading text-xl font-bold text-white">Review links and generate files</h2>
                <p className="mt-1 text-xs text-[#9C9AAE]">{workbook.accounts.length} accounts · {workbook.imapInfo.length} IMAP records · {workbook.shippingInfo.length} shipping addresses · {workbook.billingInfo.length} billing addresses</p>
              </div>
              <button type="button" onClick={() => setReviewOpen(false)} aria-label="Close review board" className="rounded border border-[#393B46] p-2 text-[#9C9AAE] hover:text-white"><X size={16} /></button>
            </header>

            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4 sm:p-6">
              {currentLinkIssues.length ? <div role="alert" className="border-l-2 border-amber-400 bg-amber-400/10 px-3 py-2 text-xs text-amber-200">{currentLinkIssues.length} link issue(s) need attention before generating dependent files: {currentLinkIssues.slice(0, 4).join(" ")}{currentLinkIssues.length > 4 ? " …" : ""}</div> : null}

              <section className="space-y-3" aria-label="Retailer accounts and linked records">
                {workbook.accounts.map((account, index) => {
                  const imap = linkedImap(account.imap_id);
                  const shipping = linkedShipping(account.shipping_id);
                  const billing = account.billing_id ? linkedBilling(account.billing_id) : shipping;
                  return (
                    <article key={`${account.account_id}-${index}`} className="border border-[#2C2D3A] bg-[#18181F] p-3 sm:p-4">
                      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2 border-b border-[#2C2D3A] pb-2">
                        <h3 className="font-semibold text-white">{account.profile_name || account.account_id}<span className="ml-2 text-xs font-normal text-[#777889]">{account.account_id}</span></h3>
                        <span className="text-[11px] text-[#9C9AAE]">{account.retailer || "Retailer not set"}</span>
                      </div>
                      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
                        <Field label="Profile name" value={account.profile_name} onChange={(value) => updateWorkbook("accounts", index, { profile_name: value })} />
                        <Field label="Account label" value={account.account_label} onChange={(value) => updateWorkbook("accounts", index, { account_label: value })} />
                        <Field label="Retailer" value={account.retailer} onChange={(value) => updateWorkbook("accounts", index, { retailer: value })} />
                        <Field label="Retailer login email" value={account.retailer_login_email} onChange={(value) => updateWorkbook("accounts", index, { retailer_login_email: value })} />
                        <Field label="Retailer login password" value={account.retailer_login_password} secret onChange={(value) => updateWorkbook("accounts", index, { retailer_login_password: value })} />
                        <label className="grid gap-1 text-[11px] font-medium text-[#9C9AAE]">IMAP link
                          <select value={account.imap_id} onChange={(event) => updateWorkbook("accounts", index, { imap_id: event.target.value })} className="rounded border border-[#393B46] bg-[#101014] px-2 py-1.5 text-xs text-white">
                            <option value="">Select IMAP</option>{workbook.imapInfo.map((row) => <option key={row.imap_id} value={row.imap_id}>{row.imap_id} · {row.email}</option>)}
                          </select>
                        </label>
                        <label className="grid gap-1 text-[11px] font-medium text-[#9C9AAE]">Shipping link
                          <select value={account.shipping_id} onChange={(event) => updateWorkbook("accounts", index, { shipping_id: event.target.value })} className="rounded border border-[#393B46] bg-[#101014] px-2 py-1.5 text-xs text-white">
                            <option value="">Select shipping</option>{workbook.shippingInfo.map((row) => <option key={row.shipping_id} value={row.shipping_id}>{row.shipping_id} · {row.recipient_name} · {row.city}</option>)}
                          </select>
                        </label>
                        <label className="grid gap-1 text-[11px] font-medium text-[#9C9AAE]">Billing link
                          <select value={account.billing_id} onChange={(event) => updateWorkbook("accounts", index, { billing_id: event.target.value })} className="rounded border border-[#393B46] bg-[#101014] px-2 py-1.5 text-xs text-white">
                            <option value="">Same as shipping</option>{billingOptions.map((row) => <option key={row.billing_id} value={row.billing_id}>{row.billing_id} · {row.cardholder_name} · {row.city}</option>)}
                          </select>
                        </label>
                        <Field label="Card group ID" value={account.card_group_id} onChange={(value) => updateWorkbook("accounts", index, { card_group_id: value })} />
                      </div>
                      <div className="mt-3 grid gap-2 border-t border-[#2C2D3A] pt-3 text-xs sm:grid-cols-2 xl:grid-cols-4">
                        <div><p className="font-semibold text-[#A9B5FF]">IMAP · {imap?.imap_id ?? "Not linked"}</p><p className="mt-1 break-all text-[#9C9AAE]">{imap ? `${imap.email} · ${imap.imap_host}:${imap.imap_port}` : "Choose an IMAP record"}</p></div>
                        <div><p className="font-semibold text-emerald-300">Shipping · {shipping?.shipping_id ?? "Not linked"}</p><p className="mt-1 text-[#9C9AAE]">{addressText(shipping)}</p></div>
                        <div><p className="font-semibold text-amber-200">Billing · {account.billing_id || (shipping ? "Same as shipping" : "Not linked")}</p><p className="mt-1 text-[#9C9AAE]">{addressText(billing)}</p></div>
                        <div><p className="font-semibold text-[#F3BD48]">Card · {account.card_group_id || "Not linked"}</p><p className="mt-1 text-[#9C9AAE]">{workbook.billingInfo.find((row) => row.card_group_id === account.card_group_id)?.card_name || "Add card details to the matching Billing Info group"}</p></div>
                      </div>
                    </article>
                  );
                })}
              </section>

              <section className="grid gap-4 xl:grid-cols-3">
                <RecordEditor title="IMAP records" count={workbook.imapInfo.length}>
                  {workbook.imapInfo.map((row, index) => <div key={row.imap_id} className="space-y-2 border-t border-[#2C2D3A] py-3 first:border-0"><p className="text-xs font-semibold text-white">{row.imap_id}</p><div className="grid gap-2 sm:grid-cols-2"><Field label="Email" value={row.email} onChange={(value) => updateWorkbook("imapInfo", index, { email: value })} /><Field label="Provider" value={row.email_provider} onChange={(value) => updateWorkbook("imapInfo", index, { email_provider: value })} /><Field label="Host" value={row.imap_host} onChange={(value) => updateWorkbook("imapInfo", index, { imap_host: value })} /><Field label="Port" value={row.imap_port} onChange={(value) => updateWorkbook("imapInfo", index, { imap_port: value })} /><Field label="Security" value={row.imap_security} onChange={(value) => updateWorkbook("imapInfo", index, { imap_security: value })} /><Field label="Password" value={row.imap_password} secret onChange={(value) => updateWorkbook("imapInfo", index, { imap_password: value })} /></div></div>)}
                </RecordEditor>
                <RecordEditor title="Shipping records" count={workbook.shippingInfo.length}>
                  {workbook.shippingInfo.map((row, index) => <div key={row.shipping_id} className="space-y-2 border-t border-[#2C2D3A] py-3 first:border-0"><p className="text-xs font-semibold text-white">{row.shipping_id}</p><div className="grid gap-2 sm:grid-cols-2"><Field label="Recipient" value={row.recipient_name} onChange={(value) => updateWorkbook("shippingInfo", index, { recipient_name: value })} /><Field label="Phone" value={row.phone} onChange={(value) => updateWorkbook("shippingInfo", index, { phone: value })} /><Field label="Address line 1" value={row.address_line_1} onChange={(value) => updateWorkbook("shippingInfo", index, { address_line_1: value })} /><Field label="Address line 2" value={row.address_line_2} onChange={(value) => updateWorkbook("shippingInfo", index, { address_line_2: value })} /><Field label="City" value={row.city} onChange={(value) => updateWorkbook("shippingInfo", index, { city: value })} /><Field label="State / Province" value={row.state_province} onChange={(value) => updateWorkbook("shippingInfo", index, { state_province: value })} /><Field label="Postal code" value={row.postal_code} onChange={(value) => updateWorkbook("shippingInfo", index, { postal_code: value })} /><Field label="Country" value={row.country} onChange={(value) => updateWorkbook("shippingInfo", index, { country: value })} /></div></div>)}
                </RecordEditor>
                <RecordEditor title="Billing and card rows" count={workbook.billingInfo.length}>
                  {workbook.billingInfo.map((row, index) => <div key={`${row.billing_id}-${row.card_group_id}`} className="space-y-2 border-t border-[#2C2D3A] py-3 first:border-0"><p className="text-xs font-semibold text-white">{row.billing_id || "Same as shipping"} · {row.card_group_id}</p><div className="grid gap-2 sm:grid-cols-2"><Field label="Billing ID" value={row.billing_id} onChange={(value) => updateWorkbook("billingInfo", index, { billing_id: value })} /><Field label="Card group ID" value={row.card_group_id} onChange={(value) => updateWorkbook("billingInfo", index, { card_group_id: value })} /><Field label="Card name" value={row.card_name} onChange={(value) => updateWorkbook("billingInfo", index, { card_name: value })} /><Field label="Cardholder name" value={row.cardholder_name} onChange={(value) => updateWorkbook("billingInfo", index, { cardholder_name: value })} /><Field label="Card brand" value={row.card_brand} onChange={(value) => updateWorkbook("billingInfo", index, { card_brand: value })} /><Field label="Card number" value={row.card_number} secret onChange={(value) => updateWorkbook("billingInfo", index, { card_number: value })} /><Field label="Expiration month" value={row.exp_month} onChange={(value) => updateWorkbook("billingInfo", index, { exp_month: value })} /><Field label="Expiration year" value={row.exp_year} onChange={(value) => updateWorkbook("billingInfo", index, { exp_year: value })} /><Field label="CVV" value={row.cvv} secret onChange={(value) => updateWorkbook("billingInfo", index, { cvv: value })} /><Field label="Phone" value={row.phone} onChange={(value) => updateWorkbook("billingInfo", index, { phone: value })} /><Field label="Address line 1" value={row.address_line_1} onChange={(value) => updateWorkbook("billingInfo", index, { address_line_1: value })} /><Field label="Address line 2" value={row.address_line_2} onChange={(value) => updateWorkbook("billingInfo", index, { address_line_2: value })} /><Field label="City" value={row.city} onChange={(value) => updateWorkbook("billingInfo", index, { city: value })} /><Field label="State / Province" value={row.state_province} onChange={(value) => updateWorkbook("billingInfo", index, { state_province: value })} /><Field label="Postal code" value={row.postal_code} onChange={(value) => updateWorkbook("billingInfo", index, { postal_code: value })} /><Field label="Country" value={row.country} onChange={(value) => updateWorkbook("billingInfo", index, { country: value })} /></div></div>)}
                </RecordEditor>
              </section>

              <section className="border-y border-[#2C2D3A] py-4">
                <h3 className="mb-3 text-sm font-semibold text-white">Card groups</h3>
                {groups.length ? <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{groups.map((group) => {
                  const card = workbook.billingInfo.find((row) => row.card_group_id === group);
                  return <div key={group} className="border border-[#2C2D3A] bg-[#18181F] px-3 py-2 text-xs"><p className="font-semibold text-[#F3BD48]">{group}</p><p className="mt-1 text-[#C6C7D0]">{card?.card_name || "Card name missing"} · {card?.card_brand || "Brand missing"}</p><p className="mt-1 text-[#9C9AAE]">{card?.card_number ? `•••• ${card.card_number.replace(/\D/g, "").slice(-4)}` : "Card number missing"} · {card?.exp_month || "MM"}/{card?.exp_year || "YYYY"}</p></div>;
                })}</div> : <p className="text-xs text-amber-200">Add card_group_id values to retailer account rows before profile generation.</p>}
              </section>

              <section>
                <h3 className="mb-2 text-sm font-semibold text-white">Files to generate</h3>
                <div className="flex flex-wrap gap-x-5 gap-y-2">{outputs.map((output) => <label key={output.value} className="inline-flex items-center gap-2 text-xs text-[#C6C7D0]"><input type="checkbox" checked={selectedOutputs.includes(output.value)} onChange={() => toggleOutput(output.value)} className="accent-[#2F5BFF]" />{output.label}</label>)}</div>
              </section>
              {error ? <p role="alert" className="text-sm text-red-400">{error}</p> : null}
            </div>

            <footer className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-[#2C2D3A] px-4 py-3 sm:px-6">
              <p className="max-w-2xl text-[11px] text-[#777889]">Passwords, card numbers, and CVVs are masked in this review. Uploaded workbook data is processed for this session and not saved.</p>
              <div className="flex gap-2">
                <button type="button" onClick={() => setReviewOpen(false)} className="rounded-md border border-[#393B46] px-3 py-2 text-sm text-[#C6C7D0]">Close</button>
                <button type="button" onClick={() => void generateFiles()} disabled={generating || selectedOutputs.length === 0} className="inline-flex items-center gap-2 rounded-md bg-[#2F5BFF] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"><Download size={15} aria-hidden="true" />{generating ? "Generating..." : "Generate & download"}</button>
              </div>
            </footer>
          </section>
        </div>
      ) : null}
    </main>
  );
}

function RecordEditor({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  return <details className="min-w-0 border border-[#2C2D3A] bg-[#18181F] p-3"><summary className="cursor-pointer text-sm font-semibold text-white">{title}<span className="ml-2 text-xs font-normal text-[#9C9AAE]">{count}</span></summary><div className="mt-2 max-h-96 overflow-y-auto">{children}</div></details>;
}