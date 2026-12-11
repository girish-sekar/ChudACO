"use client";

import { FormEvent, useMemo, useState } from "react";
import { Download } from "lucide-react";
import useSWR from "swr";
import { TargetRaffleExport } from "./target-raffle-export";
import { stellarAccountExportFiles } from "@/lib/stellar-export";
import {
  fetchJson,
  formatDate,
  toCurrency,
  type AdminBillingPendingEntry,
  type AdminCheckoutRow,
  type AdminCheckoutSummary,
  type PricingRule,
} from "@/lib/dashboard";

type CheckoutsResponse = {
  data: AdminCheckoutRow[];
  summary: AdminCheckoutSummary;
};

type PendingBillingResponse = {
  data: AdminBillingPendingEntry[];
};

type RetailerOptionsResponse = {
  data: Array<{
    userId: string;
    username: string;
    retailer?: string;
    acoRetailer?: string;
    acoRetailerLogins?: string[];
    acoAccountId: string;
    acoBotProfileName: string;
    acoLabel: string;
  }>;
};

type PricingRulesResponse = {
  data: PricingRule[];
};

type PricingRuleFormState = {
  category: string;
  priceRangeLabel: string;
  feeType: "flat" | "percent";
  feeFlat: string;
  feePercent: string;
  minPrice: string;
  maxPrice: string;
  sortOrder: string;
};

const defaultPricingRuleForm: PricingRuleFormState = {
  category: "",
  priceRangeLabel: "",
  feeType: "flat",
  feeFlat: "",
  feePercent: "",
  minPrice: "",
  maxPrice: "",
  sortOrder: "0",
};

function toDateInputValue(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export default function AdminDashboard() {
  const now = useMemo(() => new Date(), []);
  const defaultFrom = useMemo(() => {
    const date = new Date(now);
    date.setDate(date.getDate() - 30);
    return toDateInputValue(date);
  }, [now]);

  const [from, setFrom] = useState(defaultFrom);
  const [to, setTo] = useState(toDateInputValue(now));
  const [retailer, setRetailer] = useState("");
  const [status, setStatus] = useState("");
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [selectedRetailers, setSelectedRetailers] = useState<string[]>([]);
  const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>([]);
  const [premiumOnly, setPremiumOnly] = useState(false);
  const [accountSearch, setAccountSearch] = useState("");
  const [exportingCategory, setExportingCategory] = useState<"hayha" | "stellar" | "valor" | "valor-imap" | "shikari-accounts" | "shikari-imap" | "shikari-profiles" | null>(null);
  const [splitting, setSplitting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [pricingForm, setPricingForm] = useState<PricingRuleFormState>(defaultPricingRuleForm);
  const [pricingStatus, setPricingStatus] = useState<string | null>(null);
  const [pricingError, setPricingError] = useState<string | null>(null);
  const [editingPricingRuleId, setEditingPricingRuleId] = useState<string | null>(null);
  const [savingPricingRule, setSavingPricingRule] = useState(false);
  const [deletingPricingRuleId, setDeletingPricingRuleId] = useState<string | null>(null);

  const checkoutsUrl = useMemo(() => {
    const params = new URLSearchParams();
    if (from) {
      params.set("from", new Date(`${from}T00:00:00.000Z`).toISOString());
    }
    if (to) {
      params.set("to", new Date(`${to}T23:59:59.999Z`).toISOString());
    }
    if (retailer.trim()) {
      params.set("retailer", retailer.trim());
    }
    if (status) {
      params.set("status", status);
    }

    return `/api/admin/checkouts?${params.toString()}`;
  }, [from, retailer, status, to]);

  const {
    data: checkoutsData,
    error: checkoutsError,
    mutate: mutateCheckouts,
  } = useSWR<CheckoutsResponse>(checkoutsUrl, fetchJson);

  const {
    data: pendingData,
    error: pendingError,
    mutate: mutatePending,
  } = useSWR<PendingBillingResponse>("/api/admin/billing/pending", fetchJson);

  const { data: retailerOptionsData, error: retailerOptionsError, isLoading: loadingExportAccounts } = useSWR<RetailerOptionsResponse>(
    `/api/admin/export?format=json${premiumOnly ? "&premiumOnly=true" : ""}`,
    fetchJson,
  );
  const matchingUsers = Array.from(new Map(
    (retailerOptionsData?.data ?? []).map((row) => [row.userId, row.username]),
  ).values());
  const exportScopeUnavailable = premiumOnly && (
    loadingExportAccounts || !!retailerOptionsError || !retailerOptionsData?.data.length
  );

  const {
    data: pricingRulesData,
    error: pricingRulesError,
    mutate: mutatePricingRules,
  } = useSWR<PricingRulesResponse>("/api/admin/pricing-rules", fetchJson);

  const retailerOptions = useMemo(() => {
    const rows = retailerOptionsData?.data ?? [];
    const rawOptions = rows.flatMap((row) => {
      const primary = (row.retailer ?? row.acoRetailer ?? "").trim();
      const additional = (row.acoRetailerLogins ?? []).map((value) => value.trim());
      return [primary, ...additional];
    });

    // Consolidate variations like "PKC", "Pokémon Center", "PokemonCenter" into "Pokemon Center"
    const normalized = rawOptions
      .map((val) => {
        const lower = val.toLowerCase();
        if (lower === "pkc" || lower === "pokémon center" || lower === "pokemoncenter") {
          return "Pokemon Center";
        }
        return val;
      })
      .filter((value) => value.length > 0);

    return Array.from(new Set(normalized));
  }, [retailerOptionsData]);

  // cuids are time-ordered, so sorting by id descending lists the newest accounts first.
  const accountOptions = useMemo(
    () =>
      (retailerOptionsData?.data ?? [])
        .map((row) => ({ id: row.acoAccountId, name: row.acoBotProfileName, label: row.acoLabel, username: row.username }))
        .sort((a, b) => (a.id < b.id ? 1 : -1)),
    [retailerOptionsData],
  );
  const visibleAccountOptions = useMemo(() => {
    const query = accountSearch.trim().toLowerCase();
    return query
      ? accountOptions.filter((option) => `${option.name} ${option.label} ${option.username}`.toLowerCase().includes(query))
      : accountOptions;
  }, [accountOptions, accountSearch]);

  function toggleAccountSelection(accountId: string) {
    setSelectedAccountIds((current) =>
      current.includes(accountId) ? current.filter((value) => value !== accountId) : [...current, accountId],
    );
  }

  function withAccountFilter(params: URLSearchParams): URLSearchParams {
    if (selectedAccountIds.length > 0) params.set("accountIds", selectedAccountIds.join(","));
    if (premiumOnly) params.set("premiumOnly", "true");
    return params;
  }

  async function confirmBillingEntry(id: string) {
    setConfirmingId(id);

    try {
      const response = await fetch(`/api/billing/${id}/confirm`, { method: "POST" });
      if (response.ok) {
        await Promise.all([mutatePending(), mutateCheckouts()]);
      }
    } finally {
      setConfirmingId(null);
    }
  }

  async function exportCsv() {
    const response = await fetch(`/api/admin/export?${withAccountFilter(new URLSearchParams({ format: "csv" }))}`, { credentials: "include" });
    if (!response.ok) {
      return;
    }

    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "chudaco-export.csv";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }

  function toggleRetailerSelection(retailerValue: string) {
    setSelectedRetailers((current) =>
      current.includes(retailerValue)
        ? current.filter((value) => value !== retailerValue)
        : [...current, retailerValue],
    );
  }

  async function exportAccountsTxt(category: "hayha" | "stellar" | "valor", mode?: "default" | "imap") {
    const actionId = crypto.randomUUID();
    const files = category === "stellar" ? stellarAccountExportFiles(selectedRetailers) : [{
      filename: category === "hayha" ? "hayha-accounts.txt" : mode === "imap" ? "valor-imap.txt" : "valor-accounts.txt",
      mode: mode ?? "default",
    }];
    setExportingCategory(category === "valor" && mode === "imap" ? "valor-imap" : category);
    setExportError(null);

    if (category === "valor" && selectedRetailers.length === 0) {
      setExportError("Select at least one retailer before exporting Valor accounts.");
      setExportingCategory(null);
      return;
    }

    const downloadFile = async (filename: string, mode: "default" | "imap" | "amazon") => {
      const params = new URLSearchParams();
      params.set("category", category);
      if (mode) {
        params.set("mode", mode);
      }
      if (selectedRetailers.length > 0) {
        params.set("retailers", selectedRetailers.join(","));
      }
      withAccountFilter(params);

      const response = await fetch(`/api/admin/export/accounts-txt?${params.toString()}`, {
        credentials: "include",
        method: "POST",
        headers: { "X-Export-Action": actionId, "X-Export-Parts": String(files.length) },
      });

      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as
          | { error?: string; detail?: string }
          | null;
        const message = payload?.detail
          ? `${payload?.error ?? "Export failed"}: ${payload.detail}`
          : payload?.error ?? "Export failed";
        throw new Error(message);
      }

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    };

    try {
      for (const file of files) {
        await downloadFile(file.filename, file.mode);
      }
    } catch (error) {
      setExportError(error instanceof Error ? error.message : "Export failed");
    } finally {
      setExportingCategory(null);
    }
  }

  async function exportShikari(mode: "accounts" | "imap" | "profiles") {
    setExportingCategory(`shikari-${mode}`);
    setExportError(null);

    try {
      const params = withAccountFilter(new URLSearchParams({ mode }));
      if (selectedRetailers.length > 0) {
        params.set("retailers", selectedRetailers.join(","));
      }
      const response = await fetch(`/api/admin/export/shikari?${params.toString()}`, {
        credentials: "include",
        method: "POST",
        headers: { "X-Export-Action": crypto.randomUUID() },
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(payload?.error ?? "Shikari export failed.");
      }
      const blob = await response.blob();
      if (blob.size === 0 || (mode !== "accounts" && !(await blob.text()).includes("\r\n"))) {
        throw new Error("No enabled retailer accounts matched the Shikari export filters with the required details.");
      }
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = mode === "accounts" ? "shikari-accounts.txt" : `shikari-${mode}.csv`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      const warning = response.headers.get("X-Export-Warning");
      if (warning) setExportError(decodeURIComponent(warning));
    } catch (error) {
      setExportError(error instanceof Error ? error.message : "Shikari export failed.");
    } finally {
      setExportingCategory(null);
    }
  }

  async function splitRetailerExports() {
    if (selectedRetailers.length === 0) {
      setExportError("Select at least one retailer before splitting exports.");
      return;
    }

    setSplitting(true);
    setExportError(null);
    try {
      const params = withAccountFilter(new URLSearchParams({ retailers: selectedRetailers.join(",") }));
      const response = await fetch(`/api/admin/export/split?${params.toString()}`, {
        credentials: "include",
        method: "POST",
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => null) as { error?: string; detail?: string } | null;
        throw new Error(payload?.detail
          ? `${payload.error ?? "Split export failed"}: ${payload.detail}`
          : payload?.error ?? "Split export failed.");
      }

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "valor-shikari-split.zip";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (error) {
      setExportError(error instanceof Error ? error.message : "Split export failed.");
    } finally {
      setSplitting(false);
    }
  }

  async function exportStellarJson() {
    setExportError(null);

    try {
      const params = new URLSearchParams();
      if (selectedRetailers.length > 0) {
        params.set("retailers", selectedRetailers.join(","));
      }
      withAccountFilter(params);

      const response = await fetch(
        `/api/admin/export/pokemon-center-json${params.toString() ? `?${params.toString()}` : ""}`,
        { credentials: "include", method: "POST", headers: { "X-Export-Action": crypto.randomUUID() } },
      );

      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as
          | { error?: string; detail?: string }
          | null;
        const message = payload?.detail
          ? `${payload?.error ?? "Export failed"}: ${payload.detail}`
          : payload?.error ?? "Export failed";
        setExportError(message);
        return;
      }

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "stellar-accounts.json";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch {
      setExportError("Failed to download Stellar accounts JSON.");
    }
  }

  async function exportHayhaJson() {
    setExportError(null);

    try {
      const params = new URLSearchParams();
      if (selectedRetailers.length > 0) {
        params.set("retailers", selectedRetailers.join(","));
      }
      withAccountFilter(params);

      const response = await fetch(
        `/api/admin/export/target-json${params.toString() ? `?${params.toString()}` : ""}`,
        { credentials: "include", method: "POST", headers: { "X-Export-Action": crypto.randomUUID() } },
      );

      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as
          | { error?: string; detail?: string }
          | null;
        const message = payload?.detail
          ? `${payload?.error ?? "Export failed"}: ${payload.detail}`
          : payload?.error ?? "Export failed";
        setExportError(message);
        return;
      }

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "hayha-accounts.json";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch {
      setExportError("Failed to download Hayha accounts JSON.");
    }
  }

  async function exportValorJson() {
    setExportError(null);

    if (selectedRetailers.length === 0) {
      setExportError("Select at least one retailer before exporting Valor accounts.");
      return;
    }

    try {
      const params = new URLSearchParams();
      params.set("retailers", selectedRetailers.join(","));
      withAccountFilter(params);

      const response = await fetch(
        `/api/admin/export/valor-json${params.toString() ? `?${params.toString()}` : ""}`,
        { credentials: "include", method: "POST", headers: { "X-Export-Action": crypto.randomUUID() } },
      );

      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as
          | { error?: string; detail?: string }
          | null;
        const message = payload?.detail
          ? `${payload?.error ?? "Export failed"}: ${payload.detail}`
          : payload?.error ?? "Export failed";
        setExportError(message);
        return;
      }

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "valor-accounts.json";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch {
      setExportError("Failed to download Valor accounts JSON.");
    }
  }

  function startEditPricingRule(rule: PricingRule) {
    setEditingPricingRuleId(rule.id);
    setPricingError(null);
    setPricingStatus(null);
    setPricingForm({
      category: rule.category,
      priceRangeLabel: rule.priceRangeLabel,
      feeType: rule.feeType,
      feeFlat: rule.feeFlat ?? "",
      feePercent: rule.feePercent ?? "",
      minPrice: rule.minPrice ?? "",
      maxPrice: rule.maxPrice ?? "",
      sortOrder: String(rule.sortOrder),
    });
  }

  function resetPricingForm() {
    setEditingPricingRuleId(null);
    setPricingForm(defaultPricingRuleForm);
  }

  async function submitPricingRule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSavingPricingRule(true);
    setPricingStatus(null);
    setPricingError(null);

    const payload = {
      category: pricingForm.category,
      priceRangeLabel: pricingForm.priceRangeLabel,
      feeType: pricingForm.feeType,
      feeFlat: pricingForm.feeFlat || null,
      feePercent: pricingForm.feePercent || null,
      minPrice: pricingForm.minPrice || null,
      maxPrice: pricingForm.maxPrice || null,
      sortOrder: Number(pricingForm.sortOrder),
    };

    const response = await fetch(
      editingPricingRuleId
        ? `/api/admin/pricing-rules/${editingPricingRuleId}`
        : "/api/admin/pricing-rules",
      {
        method: editingPricingRuleId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
    );

    const body = (await response.json().catch(() => null)) as
      | { error?: string; details?: unknown }
      | null;

    if (!response.ok) {
      setPricingError(
        body?.error ??
          (editingPricingRuleId ? "Failed to update pricing rule." : "Failed to create pricing rule."),
      );
      setSavingPricingRule(false);
      return;
    }

    setPricingStatus(editingPricingRuleId ? "Pricing rule updated." : "Pricing rule created.");
    resetPricingForm();
    await mutatePricingRules();
    setSavingPricingRule(false);
  }

  async function deletePricingRule(id: string) {
    const confirmed = window.confirm("Delete this pricing rule?");
    if (!confirmed) {
      return;
    }

    setDeletingPricingRuleId(id);
    setPricingError(null);
    setPricingStatus(null);

    try {
      const response = await fetch(`/api/admin/pricing-rules/${id}`, { method: "DELETE" });
      const body = (await response.json().catch(() => null)) as { error?: string } | null;

      if (!response.ok) {
        setPricingError(body?.error ?? "Failed to delete pricing rule.");
        return;
      }

      setPricingStatus("Pricing rule deleted.");
      if (editingPricingRuleId === id) {
        resetPricingForm();
      }
      await mutatePricingRules();
    } finally {
      setDeletingPricingRuleId(null);
    }
  }

  const summary = checkoutsData?.summary;

  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="font-heading text-3xl font-bold">Admin</h1>
          <p className="mt-1 text-sm text-[#9C9AAE]">Cross-user checkout, billing, and export controls.</p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2 self-start">
          <a
            href="/dashboard/admin/account-workspace"
            className="inline-flex items-center justify-center gap-2 rounded-md border border-[#2C2D3A] px-3 py-2 text-sm text-[#9C9AAE] hover:text-[#F2F1F6]"
          >
            Account linking board
          </a>
          <a
            href="/api/admin/aco-batch-template"
            className="inline-flex items-center justify-center gap-2 rounded-md border border-[#2C2D3A] px-3 py-2 text-sm text-[#9C9AAE] hover:text-[#F2F1F6]"
          >
            <Download size={16} aria-hidden="true" className="shrink-0" />
            Linking workbook template
          </a>
          <a
            href="/dashboard/admin/email-export"
            className="inline-flex items-center justify-center gap-2 rounded-md border border-[#2C2D3A] px-3 py-2 text-sm text-[#9C9AAE] hover:text-[#F2F1F6]"
          >
            Email export
          </a>
          <a
            href="/dashboard/admin/profile-convert"
            className="inline-flex items-center justify-center gap-2 rounded-md border border-[#2C2D3A] px-3 py-2 text-sm text-[#9C9AAE] hover:text-[#F2F1F6]"
          >
            Profile converter
          </a>
          <button
            type="button"
            onClick={exportCsv}
            disabled={exportScopeUnavailable}
            className="inline-flex items-center justify-center gap-2 rounded-md border border-[#2C2D3A] px-3 py-2 text-sm text-[#9C9AAE] hover:text-[#F2F1F6]"
          >
            <Download size={16} aria-hidden="true" className="shrink-0" />
            Export data (CSV)
          </button>
        </div>
      </header>

      <TargetRaffleExport />

      <section aria-label="Export user filter" className="space-y-3 border-t border-[#2C2D3A] pt-4">
        <label className="flex items-center gap-2 text-sm text-[#F2F1F6]">
          <input
            type="checkbox"
            aria-label="Premium users with eligible linked IMAP only"
            checked={premiumOnly}
            disabled={splitting || exportingCategory !== null}
            onChange={(event) => {
              setPremiumOnly(event.target.checked);
              setSelectedAccountIds([]);
              setSelectedRetailers([]);
              setExportError(null);
            }}
          />
          Premium users with eligible linked IMAP only
        </label>
        {premiumOnly ? (
          <div className="space-y-2 text-sm text-[#9C9AAE]" aria-live="polite">
            {loadingExportAccounts ? <p>Checking Premium roles...</p> : retailerOptionsError ? (
              <p role="alert" className="text-[#FF5D5D]">Unable to load Premium export accounts. Retry before exporting.</p>
            ) : (
              <>
                <p>{matchingUsers.length} Premium users · {retailerOptionsData?.data.length ?? 0} eligible accounts</p>
                {matchingUsers.length > 0 ? <p className="break-words text-xs">{matchingUsers.join(", ")}</p> : <p>No eligible accounts found.</p>}
              </>
            )}
          </div>
        ) : null}
      </section>

      <fieldset disabled={exportScopeUnavailable} aria-label="Bot provider exports" className="grid min-w-0 grid-cols-1 gap-6 border-y border-[#2C2D3A] py-4 disabled:opacity-50 sm:grid-cols-2 xl:grid-cols-4">
        <fieldset className="min-w-0">
          <legend className="mb-3 text-sm font-semibold text-[#F2F1F6]">Hayha</legend>
          <div className="flex flex-wrap gap-2">
          <button
            type="button"
            aria-label="Export Hayha accounts as TXT"
            onClick={() => void exportAccountsTxt("hayha")}
            disabled={exportingCategory !== null}
            className="rounded-md bg-[#2F5BFF] px-3 py-2 text-sm font-medium text-[#F2F1F6] disabled:opacity-60"
          >
            {exportingCategory === "hayha" ? "Exporting..." : "Accounts (.txt)"}
          </button>
          <button
            type="button"
            aria-label="Export Hayha profile as JSON"
            onClick={() => void exportHayhaJson()}
            className="rounded-md border border-[#2C2D3A] px-3 py-2 text-sm text-[#9C9AAE] hover:text-[#F2F1F6]"
          >
            Profile (.json)
          </button>
          </div>
        </fieldset>

        <fieldset className="min-w-0">
          <legend className="mb-3 text-sm font-semibold text-[#F2F1F6]">Stellar</legend>
          <div className="flex flex-wrap gap-2">
          <button
            type="button"
            aria-label="Export Stellar accounts as TXT or Amazon CSV"
            onClick={() => void exportAccountsTxt("stellar")}
            disabled={exportingCategory !== null}
            className="rounded-md bg-[#2F5BFF] px-3 py-2 text-sm font-medium text-[#F2F1F6] disabled:opacity-60"
          >
            {exportingCategory === "stellar" ? "Exporting..." : "Accounts (.txt / .csv)"}
          </button>
          <button
            type="button"
            aria-label="Export Stellar profile as JSON"
            onClick={() => void exportStellarJson()}
            className="rounded-md border border-[#2C2D3A] px-3 py-2 text-sm text-[#9C9AAE] hover:text-[#F2F1F6]"
          >
            Profile (.json)
          </button>
          </div>
        </fieldset>

        <fieldset className="min-w-0">
          <legend className="mb-3 text-sm font-semibold text-[#F2F1F6]">Valor</legend>
          <div className="flex flex-wrap gap-2">
          <button
            type="button"
            aria-label="Export Valor accounts as TXT"
            onClick={() => void exportAccountsTxt("valor", "default")}
            disabled={exportingCategory !== null || selectedRetailers.length === 0}
            className="rounded-md bg-[#2F5BFF] px-3 py-2 text-sm font-medium text-[#F2F1F6] disabled:opacity-60"
          >
            {exportingCategory === "valor" ? "Exporting..." : "Accounts (.txt)"}
          </button>
          <button
            type="button"
            aria-label="Export Valor IMAP as TXT"
            onClick={() => void exportAccountsTxt("valor", "imap")}
            disabled={exportingCategory !== null || selectedRetailers.length === 0}
            className="rounded-md bg-[#2F5BFF] px-3 py-2 text-sm font-medium text-[#F2F1F6] disabled:opacity-60"
          >
            {exportingCategory === "valor-imap" ? "Exporting..." : "IMAP (.txt)"}
          </button>
          <button
            type="button"
            aria-label="Export Valor profile as JSON"
            onClick={() => void exportValorJson()}
            disabled={selectedRetailers.length === 0}
            className="rounded-md border border-[#2C2D3A] px-3 py-2 text-sm text-[#9C9AAE] hover:text-[#F2F1F6] disabled:cursor-not-allowed disabled:opacity-50"
          >
            Profile (.json)
          </button>
          </div>
        </fieldset>

        <fieldset className="min-w-0">
          <legend className="mb-3 text-sm font-semibold text-[#F2F1F6]">Shikari</legend>
          <div className="flex flex-wrap gap-2">
          <button
            type="button"
            aria-label="Export Shikari accounts as TXT"
            onClick={() => void exportShikari("accounts")}
            disabled={exportingCategory !== null}
            title={`Download Shikari retailer logins for ${selectedRetailers.join(", ") || "Target"}`}
            className="inline-flex items-center gap-2 rounded-md border border-[#2C2D3A] px-3 py-2 text-sm text-[#9C9AAE] hover:text-[#F2F1F6] disabled:opacity-60"
          >
            <Download size={16} aria-hidden="true" className="shrink-0" />
            {exportingCategory === "shikari-accounts" ? "Exporting..." : "Accounts (.txt)"}
          </button>
          <button
            type="button"
            aria-label="Export Shikari IMAP as CSV"
            onClick={() => void exportShikari("imap")}
            disabled={exportingCategory !== null}
            title={`Download Shikari IMAP credentials for ${selectedRetailers.join(", ") || "Target"}`}
            className="inline-flex items-center gap-2 rounded-md border border-[#2C2D3A] px-3 py-2 text-sm text-[#9C9AAE] hover:text-[#F2F1F6] disabled:opacity-60"
          >
            <Download size={16} aria-hidden="true" className="shrink-0" />
            {exportingCategory === "shikari-imap" ? "Exporting..." : "IMAP (.csv)"}
          </button>
          <button
            type="button"
            aria-label="Export Shikari profiles as CSV"
            onClick={() => void exportShikari("profiles")}
            disabled={exportingCategory !== null}
            title={`Download Shikari profiles for ${selectedRetailers.join(", ") || "Target"}`}
            className="inline-flex items-center gap-2 rounded-md border border-[#2C2D3A] px-3 py-2 text-sm text-[#9C9AAE] hover:text-[#F2F1F6] disabled:opacity-60"
          >
            <Download size={16} aria-hidden="true" className="shrink-0" />
            {exportingCategory === "shikari-profiles" ? "Exporting..." : "Profiles (.csv)"}
          </button>
          </div>
        </fieldset>
      </fieldset>

      <section className="rounded-xl border border-[#2C2D3A] bg-[#18181F] p-4">
        <p className="text-sm text-[#9C9AAE]">Retailer filter (account, profile, and IMAP exports)</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {retailerOptions.length === 0 ? (
            <p className="text-xs text-[#605E72]">No retailers found yet.</p>
          ) : (
            retailerOptions.map((retailerValue) => {
              const isSelected = selectedRetailers.includes(retailerValue);
              return (
                <button
                  key={retailerValue}
                  type="button"
                  onClick={() => toggleRetailerSelection(retailerValue)}
                  className={`rounded-full border px-3 py-1 text-xs ${
                    isSelected
                      ? "border-[#4C79FF] bg-[#1A2759] text-[#C8D8FF]"
                      : "border-[#2C2D3A] text-[#9C9AAE]"
                  }`}
                >
                  {retailerValue}
                </button>
              );
            })
          )}
        </div>
        <p className="mt-2 text-xs text-[#605E72]">
          {selectedRetailers.length === 0
            ? "No retailer selected: select one or more retailers to enable split exports."
            : `Selected retailers: ${selectedRetailers.join(", ")}`}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => void splitRetailerExports()}
            disabled={exportScopeUnavailable || splitting || exportingCategory !== null || selectedRetailers.length === 0}
            className="inline-flex items-center gap-2 rounded-md bg-[#2F5BFF] px-3 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Download size={16} aria-hidden="true" className="shrink-0" />
            {splitting ? "Splitting..." : "Split for Shikari / Valor"}
          </button>
          <span className="text-xs text-[#605E72]">Odd account counts go to Shikari; users are split independently.</span>
        </div>

        <p className="mt-4 text-sm text-[#9C9AAE]">Account filter (applies to all exports)</p>
        <details className="group relative mt-2 max-w-xl">
          <summary className="flex cursor-pointer list-none items-center justify-between rounded-md border border-[#2C2D3A] bg-[#101014] px-3 py-2 text-sm text-[#F2F1F6]">
            <span>
              {selectedAccountIds.length === 0
                ? "All accounts"
                : `${selectedAccountIds.length} account${selectedAccountIds.length === 1 ? "" : "s"} selected`}
            </span>
            <span className="text-xs text-[#605E72] group-open:rotate-180">▾</span>
          </summary>
          <div className="absolute z-20 mt-1 w-full rounded-md border border-[#2C2D3A] bg-[#18181F] p-2 shadow-lg">
            <div className="flex gap-2">
              <input
                type="search"
                value={accountSearch}
                onChange={(event) => setAccountSearch(event.target.value)}
                placeholder="Search by user, profile name or label"
                className="min-w-0 flex-1 rounded-md border border-[#2C2D3A] bg-[#101014] px-3 py-2 text-sm text-[#F2F1F6]"
              />
              <button
                type="button"
                onClick={() => setSelectedAccountIds([])}
                disabled={selectedAccountIds.length === 0}
                className="rounded-md border border-[#2C2D3A] px-3 text-xs text-[#9C9AAE] hover:text-[#F2F1F6] disabled:opacity-50"
              >
                Clear
              </button>
            </div>
            <ul className="mt-2 max-h-72 overflow-y-auto">
              {visibleAccountOptions.length === 0 ? (
                <li className="px-2 py-2 text-xs text-[#605E72]">No matching accounts.</li>
              ) : (
                visibleAccountOptions.map((option) => (
                  <li key={option.id}>
                    <label className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm text-[#F2F1F6] hover:bg-[#22222C]">
                      <input
                        type="checkbox"
                        checked={selectedAccountIds.includes(option.id)}
                        onChange={() => toggleAccountSelection(option.id)}
                      />
                      <span>{option.name}</span>
                      <span className="text-xs text-[#605E72]">{option.label}</span>
                      <span className="text-xs text-[#9C9AAE]">{option.username}</span>
                    </label>
                  </li>
                ))
              )}
            </ul>
            <p className="mt-1 px-2 text-xs text-[#605E72]">Newest accounts are listed first.</p>
          </div>
        </details>
        {selectedAccountIds.length > 0 ? (
          <p className="mt-2 text-xs text-[#605E72]">
            Exporting only: {accountOptions.filter((option) => selectedAccountIds.includes(option.id)).map((option) => option.name).join(", ")}
          </p>
        ) : null}
        {exportError ? <p className="mt-2 text-xs text-[#FF5D5D]">{exportError}</p> : null}
      </section>

      <section className="rounded-xl border border-[#2C2D3A] bg-[#18181F] p-4">
        <div className="grid gap-3 md:grid-cols-4">
          <label className="text-xs text-[#9C9AAE]">
            From
            <input
              type="date"
              value={from}
              onChange={(event) => setFrom(event.target.value)}
              className="mt-1 block w-full rounded-md border border-[#2C2D3A] bg-[#101014] px-2 py-2 text-sm"
            />
          </label>
          <label className="text-xs text-[#9C9AAE]">
            To
            <input
              type="date"
              value={to}
              onChange={(event) => setTo(event.target.value)}
              className="mt-1 block w-full rounded-md border border-[#2C2D3A] bg-[#101014] px-2 py-2 text-sm"
            />
          </label>
          <label className="text-xs text-[#9C9AAE]">
            Retailer filter
            <input
              value={retailer}
              onChange={(event) => setRetailer(event.target.value)}
              placeholder="Nike"
              className="mt-1 block w-full rounded-md border border-[#2C2D3A] bg-[#101014] px-2 py-2 text-sm"
            />
          </label>
          <label className="text-xs text-[#9C9AAE]">
            Status filter
            <select
              value={status}
              onChange={(event) => setStatus(event.target.value)}
              className="mt-1 block w-full rounded-md border border-[#2C2D3A] bg-[#101014] px-2 py-2 text-sm"
            >
              <option value="">All</option>
              <option value="success">Success</option>
              <option value="failed">Failed</option>
              <option value="pending">Pending</option>
            </select>
          </label>
        </div>
      </section>

      {checkoutsError ? <p className="text-sm text-[#FF5D5D]">Failed to load admin checkouts.</p> : null}
      {pendingError ? <p className="text-sm text-[#FF5D5D]">Failed to load pending billing entries.</p> : null}

      {summary ? (
        <section className="grid gap-4 md:grid-cols-5">
          <article className="rounded-xl border border-[#2C2D3A] bg-[#18181F] p-4">
            <p className="text-xs text-[#605E72]">Total checkouts</p>
            <p className="mt-2 font-heading text-3xl font-bold">{summary.totalCheckouts}</p>
          </article>
          <article className="rounded-xl border border-[#2C2D3A] bg-[#18181F] p-4">
            <p className="text-xs text-[#605E72]">Success</p>
            <p className="mt-2 font-heading text-3xl font-bold text-[#4ADE80]">{summary.successCount}</p>
          </article>
          <article className="rounded-xl border border-[#2C2D3A] bg-[#18181F] p-4">
            <p className="text-xs text-[#605E72]">Failed</p>
            <p className="mt-2 font-heading text-3xl font-bold text-[#FF5D5D]">{summary.failedCount}</p>
          </article>
          <article className="rounded-xl border border-[#2C2D3A] bg-[#18181F] p-4">
            <p className="text-xs text-[#605E72]">Pending</p>
            <p className="mt-2 font-heading text-3xl font-bold text-[#FFCB3C]">{summary.pendingCount}</p>
          </article>
          <article className="rounded-xl border border-[#2C2D3A] bg-[#18181F] p-4">
            <p className="text-xs text-[#605E72]">Total volume</p>
            <p className="mt-2 font-heading text-3xl font-bold">{toCurrency(summary.totalDollarVolume)}</p>
          </article>
        </section>
      ) : null}

      <section className="space-y-3">
        <h2 className="font-heading text-2xl font-semibold">Pending payment confirmations</h2>
        {pendingData?.data.map((entry) => (
          <article key={entry.id} className="rounded-xl border border-[#2C2D3A] bg-[#18181F] p-4">
            <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <div>
                <p className="font-heading text-xl font-semibold">{toCurrency(entry.feeAmount)}</p>
                <p className="mt-1 text-sm text-[#9C9AAE]">
                  {entry.user.username} • {entry.checkout?.retailer ?? "N/A"} • {entry.checkout?.item ?? "Manual entry"}
                </p>
                <p className="mt-1 text-xs text-[#605E72]">
                  Marked paid: {entry.paidMarkedAt ? formatDate(entry.paidMarkedAt) : "Unknown"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void confirmBillingEntry(entry.id)}
                disabled={confirmingId === entry.id}
                className="rounded-md bg-[#2F5BFF] px-3 py-2 text-sm font-medium text-[#F2F1F6] disabled:opacity-60"
              >
                {confirmingId === entry.id ? "Confirming..." : "Confirm"}
              </button>
            </div>
          </article>
        ))}
        {pendingData && pendingData.data.length === 0 ? (
          <p className="text-sm text-[#605E72]">No pending confirmations.</p>
        ) : null}
      </section>

      <section className="space-y-3">
        <h2 className="font-heading text-2xl font-semibold">Pricing rules</h2>
        {pricingRulesError ? <p className="text-sm text-[#FF5D5D]">Failed to load pricing rules.</p> : null}

        <form
          onSubmit={(event) => void submitPricingRule(event)}
          className="grid gap-2 rounded-xl border border-[#2C2D3A] bg-[#18181F] p-4 md:grid-cols-4"
        >
          <input
            value={pricingForm.category}
            onChange={(event) =>
              setPricingForm((current) => ({ ...current, category: event.target.value }))
            }
            placeholder="Category"
            required
            className="rounded-md border border-[#2C2D3A] bg-[#101014] px-3 py-2 text-sm"
          />
          <input
            value={pricingForm.priceRangeLabel}
            onChange={(event) =>
              setPricingForm((current) => ({ ...current, priceRangeLabel: event.target.value }))
            }
            placeholder="Price range label"
            required
            className="rounded-md border border-[#2C2D3A] bg-[#101014] px-3 py-2 text-sm"
          />
          <select
            value={pricingForm.feeType}
            onChange={(event) =>
              setPricingForm((current) => ({
                ...current,
                feeType: event.target.value as "flat" | "percent",
              }))
            }
            className="rounded-md border border-[#2C2D3A] bg-[#101014] px-3 py-2 text-sm"
          >
            <option value="flat">Flat</option>
            <option value="percent">Percent</option>
          </select>
          <input
            value={pricingForm.sortOrder}
            onChange={(event) =>
              setPricingForm((current) => ({ ...current, sortOrder: event.target.value }))
            }
            placeholder="Sort order"
            required
            type="number"
            className="rounded-md border border-[#2C2D3A] bg-[#101014] px-3 py-2 text-sm"
          />
          <input
            value={pricingForm.feeFlat}
            onChange={(event) =>
              setPricingForm((current) => ({ ...current, feeFlat: event.target.value }))
            }
            placeholder="Fee flat"
            className="rounded-md border border-[#2C2D3A] bg-[#101014] px-3 py-2 text-sm"
          />
          <input
            value={pricingForm.feePercent}
            onChange={(event) =>
              setPricingForm((current) => ({ ...current, feePercent: event.target.value }))
            }
            placeholder="Fee percent"
            className="rounded-md border border-[#2C2D3A] bg-[#101014] px-3 py-2 text-sm"
          />
          <input
            value={pricingForm.minPrice}
            onChange={(event) =>
              setPricingForm((current) => ({ ...current, minPrice: event.target.value }))
            }
            placeholder="Min price"
            className="rounded-md border border-[#2C2D3A] bg-[#101014] px-3 py-2 text-sm"
          />
          <input
            value={pricingForm.maxPrice}
            onChange={(event) =>
              setPricingForm((current) => ({ ...current, maxPrice: event.target.value }))
            }
            placeholder="Max price (blank for no cap)"
            className="rounded-md border border-[#2C2D3A] bg-[#101014] px-3 py-2 text-sm"
          />
          <div className="md:col-span-4 flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={savingPricingRule}
              className="rounded-md bg-[#2F5BFF] px-3 py-2 text-sm font-medium text-[#F2F1F6] disabled:opacity-60"
            >
              {savingPricingRule
                ? "Saving..."
                : editingPricingRuleId
                  ? "Update pricing rule"
                  : "Add pricing rule"}
            </button>
            {editingPricingRuleId ? (
              <button
                type="button"
                onClick={resetPricingForm}
                className="rounded-md border border-[#2C2D3A] px-3 py-2 text-sm text-[#9C9AAE]"
              >
                Cancel edit
              </button>
            ) : null}
          </div>
          {pricingStatus ? <p className="text-xs text-[#4ADE80] md:col-span-4">{pricingStatus}</p> : null}
          {pricingError ? <p className="text-xs text-[#FF5D5D] md:col-span-4">{pricingError}</p> : null}
        </form>

        <div className="rounded-xl border border-[#2C2D3A] bg-[#18181F] overflow-hidden">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-[#2C2D3A] text-[#9C9AAE]">
                <th className="px-3 py-2 font-medium">Category</th>
                <th className="px-3 py-2 font-medium">Range label</th>
                <th className="px-3 py-2 font-medium">Bounds</th>
                <th className="px-3 py-2 font-medium">Fee</th>
                <th className="px-3 py-2 font-medium">Sort</th>
                <th className="px-3 py-2 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {(pricingRulesData?.data ?? []).map((rule) => (
                <tr key={rule.id} className="border-b border-[#2C2D3A]/70 last:border-0">
                  <td className="px-3 py-2 text-[#F2F1F6]">{rule.category}</td>
                  <td className="px-3 py-2 text-[#9C9AAE]">{rule.priceRangeLabel}</td>
                  <td className="px-3 py-2 text-[#9C9AAE]">
                    {rule.minPrice ?? "0"} - {rule.maxPrice ?? "No cap"}
                  </td>
                  <td className="px-3 py-2 text-[#F2F1F6]">
                    {rule.feeType === "flat" ? toCurrency(rule.feeFlat ?? 0) : `${rule.feePercent ?? 0}%`}
                  </td>
                  <td className="px-3 py-2 text-[#9C9AAE]">{rule.sortOrder}</td>
                  <td className="px-3 py-2">
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => startEditPricingRule(rule)}
                        className="rounded-md border border-[#2C2D3A] px-2 py-1 text-xs text-[#9C9AAE] hover:text-[#F2F1F6]"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => void deletePricingRule(rule.id)}
                        disabled={deletingPricingRuleId === rule.id}
                        className="rounded-md border border-[#5A2323] px-2 py-1 text-xs text-[#FF9A9A] hover:text-[#FFD1D1] disabled:opacity-60"
                      >
                        {deletingPricingRuleId === rule.id ? "Deleting..." : "Delete"}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {pricingRulesData && pricingRulesData.data.length === 0 ? (
                <tr>
                  <td className="px-3 py-3 text-[#605E72]" colSpan={6}>
                    No pricing rules found.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="font-heading text-2xl font-semibold">Checkout rows</h2>
        {checkoutsData?.data.map((row) => (
          <article key={row.id} className="rounded-xl border border-[#2C2D3A] bg-[#18181F] p-4">
            <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
              <div>
                <p className="font-heading text-lg font-semibold">{row.item}</p>
                <p className="text-sm text-[#9C9AAE]">
                  {row.retailer} • {toCurrency(row.price)} • {row.user.username}
                </p>
                <p className="text-xs text-[#605E72]">
                  Account: {row.acoAccount?.label ?? "n/a"} • {formatDate(row.occurredAt)}
                </p>
                <p className="text-xs text-[#605E72]">Order #: {row.orderNumber ?? "n/a"}</p>
              </div>
              <span
                className={`rounded-full border px-2 py-1 text-xs ${
                  row.status === "success"
                    ? "border-[#4ADE80]/40 text-[#4ADE80]"
                    : row.status === "failed"
                      ? "border-[#FF5D5D]/40 text-[#FF5D5D]"
                      : "border-[#FFCB3C]/40 text-[#FFCB3C]"
                }`}
              >
                {row.status}
              </span>
            </div>
          </article>
        ))}
      </section>
    </div>
  );
}
