"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import useSWR from "swr";
import { ChevronRight, CircleCheck, CircleX, ContactRound, Copy, CreditCard, Download, Eye, EyeOff, FileUp, KeyRound, Link2, LoaderCircle, LockKeyhole, Mail, MapPin, Pencil, Plus, Search, Settings2, Store, Trash2, Upload, X } from "lucide-react";
import styles from "./modular-workspace.module.css";
import { AccountPullActivity, latestAccountPull, type AccountPullsResponse } from "./pull-activity";
import { CARD_BRAND_OPTIONS } from "@/lib/card-brand";
import { EMAIL_PROVIDER_HOSTS, imapHostForProvider } from "@/lib/email-providers";
import { AmazonLoginFields } from "@/components/amazon-login-fields";
import {
  fetchJson,
  type AcoAccount,
  type AcoCardEntry,
  type AcoImapConfigEntry,
  type AcoProfileEntry,
  type CardOnFile,
  type LinkedAccountRef,
  type RetailerLoginDraft,
} from "@/lib/dashboard";

type Section = "accounts" | "profiles" | "cards" | "imap";
type LibrarySection = Exclude<Section, "accounts">;
type CsvRow = Record<string, string>;
type ImportState = { rows: CsvRow[]; error: string | null; fileName: string };
type Editor = { section: Section; id: string | null };
type EditorTab = "account" | "logins" | "links";
type LoginDraft = RetailerLoginDraft;
type LinkDraft = { profileId: string; cardId: string; imapConfigId: string; retailerCards: Record<string, string>; retailerProfiles: Record<string, string> };
type LinkKey = Exclude<keyof LinkDraft, "retailerCards" | "retailerProfiles">;

const emailProviders = Object.keys(EMAIL_PROVIDER_HOSTS);

const profileFields = [
  "shippingName", "shippingPhone", "shippingAddr", "shippingCity", "shippingState", "shippingZip",
  "billingName", "billingPhone", "billingAddr", "billingCity", "billingState", "billingZip",
] as const;

const csvColumns: Record<Section, string[]> = {
  accounts: ["accountNumber", "retailer", "loginEmail", "loginPassword", "enabled", "profileName", "defaultCardName", "retailerCardName", "imapEmail", "region", "authenticatorKey", "accountType", "cvv"],
  profiles: [
    "profileName", "shippingName", "shippingPhone", "shippingAddr", "shippingAddr2", "shippingCity", "shippingState", "shippingZip",
    "billingSameAsShipping", "billingName", "billingPhone", "billingAddr", "billingAddr2", "billingCity", "billingState", "billingZip",
  ],
  cards: ["cardName", "cardholderName", "cardBrand", "cardNumber", "expMonth", "expYear", "cvv"],
  imap: ["email", "emailProvider", "imapHost", "imapPort", "imapSecurity", "password"],
};

const csvRequired: Record<Section, string[]> = {
  accounts: ["accountNumber", "retailer", "loginEmail"],
  profiles: ["profileName"],
  cards: ["cardName", "cardholderName", "cardBrand", "cardNumber", "expMonth", "expYear", "cvv"],
  imap: ["email", "imapPort", "imapSecurity"],
};

const csvExamples: Record<Section, string[]> = {
  accounts: [
    "REPLACE_ME_ACCOUNT_NUMBER", "Target", "REPLACE_ME_EMAIL@example.com", "REPLACE_ME_PASSWORD", "true",
    "REPLACE_ME_PROFILE_NAME", "REPLACE_ME_CARD_NAME", "", "REPLACE_ME_IMAP_EMAIL@example.com", "", "", "", "",
  ],
  profiles: [
    "REPLACE_ME_PROFILE_NAME", "REPLACE_ME_NAME", "REPLACE_ME_PHONE", "REPLACE_ME_ADDRESS", "",
    "REPLACE_ME_CITY", "REPLACE_ME_STATE", "REPLACE_ME_ZIP", "true", "", "", "", "", "", "", "",
  ],
  cards: ["REPLACE_ME_CARD_NAME", "REPLACE_ME_CARDHOLDER", "Visa", "REPLACE_ME_CARD_NUMBER", "12", "2030", "REPLACE_ME_CVV"],
  imap: ["REPLACE_ME_EMAIL@example.com", "Gmail", "imap.gmail.com", "993", "SSL/TLS", "REPLACE_ME_PASSWORD"],
};

const sectionLabels: Record<Section, string> = {
  accounts: "Accounts",
  profiles: "Profiles",
  cards: "Cards",
  imap: "IMAP",
};

const itemLabels: Record<Section, string> = {
  accounts: "Account",
  profiles: "Profile",
  cards: "Card",
  imap: "IMAP inbox",
};

const sectionIcons = { accounts: ContactRound, profiles: MapPin, cards: CreditCard, imap: Mail };

const libraryEndpoints: Record<LibrarySection, string> = {
  profiles: "/api/aco-profiles",
  cards: "/api/aco-cards",
  imap: "/api/aco-imap-configs",
};

function libraryUrl(section: LibrarySection, id?: string | null): string {
  return id ? `${libraryEndpoints[section]}/${id}` : libraryEndpoints[section];
}

function parseCsv(source: string): CsvRow[] {
  const matrix: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (quoted) {
      if (character === '"' && source[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
      } else {
        field += character;
      }
    } else if (character === '"') {
      quoted = true;
    } else if (character === ",") {
      row.push(field.trim());
      field = "";
    } else if (character === "\n") {
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) matrix.push(row);
      row = [];
      field = "";
    } else if (character !== "\r") {
      field += character;
    }
  }

  row.push(field.trim());
  if (row.some((cell) => cell.length > 0)) matrix.push(row);
  if (quoted) throw new Error("CSV contains an unclosed quoted field.");
  if (matrix.length < 2) throw new Error("Add a header row and at least one data row.");

  const headers = matrix[0].map((header) => header.trim());
  if (headers.some((header) => !header) || new Set(headers).size !== headers.length) {
    throw new Error("Headers must be present and unique.");
  }

  return matrix.slice(1).map((values, rowIndex) => {
    if (values.length !== headers.length) throw new Error(`Row ${rowIndex + 2} has a different number of columns than the header.`);
    return Object.fromEntries(headers.map((header, index) => [header, values[index] ?? ""]));
  });
}

function clean(value: string | null | undefined): string {
  return value?.trim() ?? "";
}

function toNullable(value: string | null | undefined): string | null {
  return clean(value) || null;
}

function splitAddressLines(value: string | null | undefined) {
  const [line1 = "", ...remainingLines] = (value ?? "").replace(/\r\n/g, "\n").split("\n");
  return { line1, line2: remainingLines.join("\n") };
}

function joinAddressLines(line1: string | null | undefined, line2: string | null | undefined): string | null {
  return [clean(line1), clean(line2)].filter(Boolean).join("\n") || null;
}

function accountBasePayload(account: AcoAccount) {
  return {
    label: account.label,
    retailer: account.retailer,
    email: account.email,
    emailProvider: account.emailProvider,
    onlyOneCheckout: account.onlyOneCheckout,
    targetRaffleEnabled: account.targetRaffleEnabled,
    loginEmail: account.loginEmail ?? account.retailerLogins[0]?.loginEmail ?? account.email,
    shippingName: account.shippingName,
    shippingPhone: account.shippingPhone,
    shippingAddr: account.shippingAddr,
    shippingCity: account.shippingCity,
    shippingState: account.shippingState,
    shippingZip: account.shippingZip,
    billingSameAsShipping: account.billingSameAsShipping,
    billingName: account.billingName,
    billingPhone: account.billingPhone,
    billingAddr: account.billingAddr,
    billingCity: account.billingCity,
    billingState: account.billingState,
    billingZip: account.billingZip,
    imapHost: account.imapHost,
    imapPort: account.imapPort,
    imapSecurity: account.imapSecurity,
    status: account.status,
  };
}

function downloadTemplate(section: Section) {
  const escapeCsvCell = (value: string) => /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
  const csv = [csvColumns[section], csvExamples[section]]
    .map((row) => row.map(escapeCsvCell).join(","))
    .join("\n") + "\n";
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `chudaco-${section}-template.csv`;
  anchor.click();
  URL.revokeObjectURL(url);
}

function csvPreviewValue(key: string, value: string): string {
  if (key.toLowerCase().includes("password") || key.toLowerCase() === "cvv" || key.toLowerCase() === "authenticatorkey") return value ? "••••••" : "";
  if (key.toLowerCase() === "cardnumber" && value) return `•••• ${value.replace(/\D/g, "").slice(-4)}`;
  return value;
}

async function sendJson<T = unknown>(url: string, method: string, body?: unknown): Promise<{ data: T; warning?: string | null }> {
  const response = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error([payload?.error, payload?.detail].filter(Boolean).join(" ") || `Request failed (HTTP ${response.status}).`);
  }
  return payload;
}

function linkedAccountsLabel(accounts: LinkedAccountRef[]): string {
  return accounts.map((account) => `#${account.accountNumber} ${account.label}`).join(", ");
}

function cardSummary(card: AcoCardEntry): string {
  if (card.label.includes(card.last4)) return card.label;
  return `${card.label} · ${card.cardBrand} ···· ${card.last4}`;
}

function cardLinkLabels(card: AcoCardEntry): string[] {
  return [
    ...card.accounts.map((account) => `#${account.accountNumber} ${account.label} (default)`),
    ...card.retailerCards.map(({ retailer, acoAccount }) => `#${acoAccount.accountNumber} ${acoAccount.label} (${retailer})`),
  ];
}

function profileLinkLabels(profile: AcoProfileEntry): string[] {
  return [
    ...profile.accounts.map((account) => `#${account.accountNumber} ${account.label}`),
    ...(profile.retailerProfiles ?? []).map(({ retailer, acoAccount }) => `#${acoAccount.accountNumber} ${acoAccount.label} (${retailer})`),
  ];
}

export function ModularAccountsWorkspace({
  accounts,
  cardByAccount,
  onRefresh,
  loading,
  loadError,
  retailers,
  totalPokemonCenterProfiles,
  maxPokemonCenterProfiles,
  managedPokemonCenterLimit,
  managedPokemonCenterProfiles,
}: {
  accounts: AcoAccount[];
  cardByAccount: Record<string, CardOnFile | null>;
  onRefresh: () => Promise<unknown>;
  loading: boolean;
  loadError: boolean;
  retailers: string[];
  totalPokemonCenterProfiles: number;
  maxPokemonCenterProfiles: number;
  managedPokemonCenterLimit: number;
  managedPokemonCenterProfiles: number;
}) {
  const { data: profilesData, error: profilesError, mutate: mutateProfiles } = useSWR<{ data: AcoProfileEntry[] }>("/api/aco-profiles", fetchJson);
  const { data: cardsData, error: cardsError, mutate: mutateCards } = useSWR<{ data: AcoCardEntry[] }>("/api/aco-cards", fetchJson);
  const { data: imapData, error: imapError, mutate: mutateImap } = useSWR<{ data: AcoImapConfigEntry[] }>("/api/aco-imap-configs", fetchJson);
  const { data: pullsData, error: pullsError, mutate: mutatePulls } = useSWR<AccountPullsResponse>("/api/account-pulls", fetchJson, { refreshInterval: 30000, revalidateOnFocus: true });
  const profiles = profilesData?.data ?? [];
  const cards = cardsData?.data ?? [];
  const imapConfigs = imapData?.data ?? [];
  const librariesLoaded = Boolean(profilesData && cardsData && imapData);
  const libraryError = Boolean(profilesError || cardsError || imapError);

  const [section, setSection] = useState<Section>("accounts");
  const [search, setSearch] = useState("");
  const [retailerFilter, setRetailerFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [visiblePasswords, setVisiblePasswords] = useState<Set<number>>(new Set());
  const [importState, setImportState] = useState<ImportState>({ rows: [], error: null, fileName: "" });
  const [importing, setImporting] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [editorError, setEditorError] = useState<string | null>(null);
  const [editorTab, setEditorTab] = useState<EditorTab>("account");
  const [editorDirty, setEditorDirty] = useState(false);
  const [savingEditor, setSavingEditor] = useState(false);
  const [loginDrafts, setLoginDrafts] = useState<LoginDraft[]>([]);
  const [linkDraft, setLinkDraft] = useState<LinkDraft>({ profileId: "", cardId: "", imapConfigId: "", retailerCards: {}, retailerProfiles: {} });
  const [importingCards, setImportingCards] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [duplicatingProfileId, setDuplicatingProfileId] = useState<string | null>(null);
  const [testingImapId, setTestingImapId] = useState<string | null>(null);
  const [imapTestResults, setImapTestResults] = useState<Record<string, { success: boolean; message: string }>>({});
  const fileRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!editor) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialogRef.current?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus();
    };
  }, [editor]);

  const profileById = new Map(profiles.map((profile) => [profile.id, profile]));
  const cardById = new Map(cards.map((card) => [card.id, card]));
  const imapById = new Map(imapConfigs.map((config) => [config.id, config]));

  const editingAccount = editor?.section === "accounts" && editor.id ? accounts.find((account) => account.id === editor.id) ?? null : null;
  const editingProfile = editor?.section === "profiles" && editor.id ? profileById.get(editor.id) ?? null : null;
  const editingCard = editor?.section === "cards" && editor.id ? cardById.get(editor.id) ?? null : null;
  const editingImap = editor?.section === "imap" && editor.id ? imapById.get(editor.id) ?? null : null;
  const editingLinks = editingCard
    ? cardLinkLabels(editingCard)
    : editingProfile
      ? profileLinkLabels(editingProfile)
      : (editingImap?.accounts ?? []).map((account) => `#${account.accountNumber} ${account.label}`);
  const draftRetailers = Array.from(
    new Map(loginDrafts.map((login) => login.retailer.trim()).filter(Boolean).map((retailer) => [retailer.toLowerCase(), retailer])).values(),
  );
  const draftRetailerCard = (retailer: string) =>
    Object.entries(linkDraft.retailerCards).find(([key]) => key.toLowerCase() === retailer.toLowerCase())?.[1] ?? "";
  const draftRetailerProfile = (retailer: string) =>
    Object.entries(linkDraft.retailerProfiles).find(([key]) => key.toLowerCase() === retailer.toLowerCase())?.[1] ?? "";

  const retailerChoices = Array.from(new Set([
    ...retailers,
    ...accounts.flatMap((account) => [account.retailer, ...account.retailerLogins.map((login) => login.retailer), ...(account.retailerCards ?? []).map((card) => card.retailer)]),
  ]));
  const providerChoices = Array.from(new Set([
    ...emailProviders,
    ...imapConfigs.map((config) => config.emailProvider).filter((provider): provider is string => Boolean(provider)),
  ]));

  async function refreshAll() {
    await Promise.all([onRefresh(), mutateProfiles(), mutateCards(), mutateImap()]);
  }

  function field(label: string, name: string, defaultValue = "", type = "text", required = false) {
    return (
      <label className="grid gap-1 text-xs text-[#9C9AAE]">
        <span>{label}</span>
        <input
          name={name}
          type={type}
          defaultValue={defaultValue}
          required={required}
          className="min-w-0 rounded-md border border-[#2C2D3A] bg-[#101014] px-3 py-2 text-sm text-[#F2F1F6]"
        />
      </label>
    );
  }

  function addressLine2Field(label: string, name: string, defaultValue = "") {
    return (
      <label className="grid gap-1 text-xs text-[#9C9AAE]">
        <span>{label}</span>
        <textarea
          name={name}
          rows={2}
          defaultValue={defaultValue}
          className="min-w-0 resize-y rounded-md border border-[#2C2D3A] bg-[#101014] px-3 py-2 text-sm text-[#F2F1F6]"
        />
      </label>
    );
  }

  function linkSelect(label: string, key: LinkKey, options: Array<{ id: string; label: string }>) {
    return (
      <label className="grid gap-1 text-xs text-[#9C9AAE]">
        <span>{label}</span>
        <select
          value={linkDraft[key]}
          onChange={(event) => setLinkDraft((current) => ({ ...current, [key]: event.target.value }))}
          className="min-w-0 rounded-md border border-[#2C2D3A] bg-[#101014] px-3 py-2 text-sm text-[#F2F1F6]"
        >
          <option value="">Not linked</option>
          {options.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
        </select>
      </label>
    );
  }

  function selectSection(next: Section) {
    setSection(next);
    setSearch("");
    setRetailerFilter("");
    setStatusFilter("");
    setImportState({ rows: [], error: null, fileName: "" });
    setStatus(null);
    setActionError(null);
    setEditor(null);
  }

  function openEditor(nextSection: Section, id?: string | null) {
    setEditor({ section: nextSection, id: id ?? null });
    setEditorTab("account");
    setEditorDirty(!id);
    setVisiblePasswords(new Set());
    setEditorError(null);
    setStatus(null);
    setActionError(null);
    if (nextSection === "accounts") {
      const account = id ? accounts.find((entry) => entry.id === id) : undefined;
      setLoginDrafts(account
        ? (account.retailerLogins.length ? account.retailerLogins : [{ id: account.id, retailer: account.retailer, loginEmail: account.loginEmail ?? "", enabled: true }])
            .map((login) => ({ ...login, loginPassword: "", authenticatorKey: "", cvv: undefined }))
        : [{ retailer: "", loginEmail: "", loginPassword: "", enabled: true }]);
      setLinkDraft({
        profileId: account?.profileId ?? "",
        cardId: account?.cardId ?? "",
        imapConfigId: account?.imapConfigId ?? "",
        retailerCards: Object.fromEntries((account?.retailerCards ?? []).map((card) => [card.retailer, card.cardId ?? ""])),
        retailerProfiles: Object.fromEntries((account?.retailerProfiles ?? []).map((entry) => [entry.retailer, entry.profileId])),
      });
    }
  }

  function updateLoginDraft(index: number, field: keyof LoginDraft, value: string | boolean) {
    setEditorDirty(true);
    setLoginDrafts((current) => current.map((login, entryIndex) => entryIndex === index ? {
      ...login,
      ...(field === "retailer" ? { loginPasswordSet: false, authenticatorKeySet: false, cvvSet: false, cvv: undefined } : {}),
      [field]: value,
    } : login));
  }

  function closeEditor() {
    if (savingEditor) return;
    if (editorDirty && !window.confirm("Discard unsaved changes?")) return;
    setEditor(null);
  }

  async function testImapConnection(config: AcoImapConfigEntry) {
    setTestingImapId(config.id);
    setImapTestResults((current) => {
      const next = { ...current };
      delete next[config.id];
      return next;
    });

    try {
      const response = await fetch(`/api/aco-imap-configs/${config.id}/test`, { method: "POST" });
      const payload = (await response.json().catch(() => null)) as { success?: boolean; error?: string } | null;
      const success = response.ok && payload?.success === true;
      const message = success
        ? "IMAP connection succeeded."
        : payload?.error ?? `IMAP test failed (HTTP ${response.status}).`;
      setImapTestResults((current) => ({ ...current, [config.id]: { success, message } }));
    } catch (error) {
      setImapTestResults((current) => ({
        ...current,
        [config.id]: {
          success: false,
          message: error instanceof Error ? error.message : "Could not reach the IMAP test service.",
        },
      }));
    } finally {
      setTestingImapId(null);
    }
  }

  async function deleteAccount(account: AcoAccount) {
    const name = `#${account.accountNumber} ${account.label}`;
    if (!window.confirm(`Delete account ${name}? Linked profiles, cards, and IMAP inboxes stay in your library.`)) return;
    setDeletingId(account.id);
    setStatus(null);
    setActionError(null);
    try {
      await sendJson(`/api/aco-accounts/${account.id}`, "DELETE");
      if (editor?.section === "accounts" && editor.id === account.id) setEditor(null);
      await refreshAll();
      setStatus(`Account ${name} deleted.`);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Failed to delete account.");
    } finally {
      setDeletingId(null);
    }
  }

  async function deleteEntry(kind: LibrarySection, id: string, name: string) {
    if (!window.confirm(`Delete ${name}? This cannot be undone.`)) return;
    setDeletingId(id);
    setStatus(null);
    setActionError(null);
    try {
      await sendJson(libraryUrl(kind, id), "DELETE");
      await refreshAll();
      setStatus(`${name} deleted.`);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Could not delete.");
    } finally {
      setDeletingId(null);
    }
  }

  async function duplicateProfile(profile: AcoProfileEntry) {
    const taken = new Set(profiles.map((entry) => entry.name.toLowerCase()));
    const base = `${profile.name} (copy)`;
    let name = base.slice(0, 120);
    for (let suffix = 2; taken.has(name.toLowerCase()); suffix += 1) {
      const ending = ` (copy ${suffix})`;
      name = `${profile.name.slice(0, 120 - ending.length)}${ending}`;
    }

    setDuplicatingProfileId(profile.id);
    setStatus(null);
    setActionError(null);
    try {
      await sendJson(libraryUrl("profiles"), "POST", {
        name,
        billingSameAsShipping: profile.billingSameAsShipping,
        ...Object.fromEntries(profileFields.map((key) => [key, profile[key]])),
      });
      await refreshAll();
      setStatus(`Profile copied as ${name}.`);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Could not copy profile.");
    } finally {
      setDuplicatingProfileId(null);
    }
  }

  async function importExistingCards() {
    setImportingCards(true);
    setStatus(null);
    setActionError(null);
    try {
      const { data } = await sendJson<{ created: number; linked: number; skipped: string[] }>("/api/aco-cards/import", "POST");
      await refreshAll();
      setStatus(`Imported ${data.created} card${data.created === 1 ? "" : "s"} and linked ${data.linked} account card${data.linked === 1 ? "" : "s"}.`);
      if (data.skipped.length) setActionError(`Skipped: ${data.skipped.join(" ")}`);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Could not import existing cards.");
    } finally {
      setImportingCards(false);
    }
  }

  async function submitEditor(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor) return;
    if (!event.currentTarget.checkValidity()) {
      const invalidField = event.currentTarget.querySelector<HTMLInputElement | HTMLSelectElement>(":invalid");
      const panel = invalidField?.closest<HTMLElement>("[data-editor-panel]");
      if (panel) setEditorTab(panel.dataset.editorPanel as EditorTab);
      requestAnimationFrame(() => invalidField?.reportValidity());
      return;
    }
    const formData = new FormData(event.currentTarget);
    const value = (name: string) => String(formData.get(name) ?? "").trim();
    const nullable = (name: string) => value(name) || null;
    const warnings: string[] = [];
    setSavingEditor(true);
    setEditorError(null);
    try {
      if (editor.section === "accounts") {
        const logins = loginDrafts.map((login) => ({
          ...login,
          retailer: login.retailer.trim(),
          loginEmail: login.loginEmail.trim(),
          loginPassword: login.loginPassword.trim() ? login.loginPassword : undefined,
          authenticatorKey: login.authenticatorKey?.trim() || undefined,
          enabled: login.enabled,
        }));
        if (logins.length === 0 || logins.some((login) => !login.retailer || !/^\S+@\S+\.\S+$/.test(login.loginEmail))) {
          throw new Error("Add at least one retailer login with a valid email.");
        }
        const accountFields = {
          label: value("label"),
          retailer: logins[0].retailer,
          email: editingAccount?.email ?? null,
          emailProvider: editingAccount?.emailProvider ?? null,
          onlyOneCheckout: formData.get("onlyOneCheckout") === "on",
          targetRaffleEnabled: logins.some((login) => login.retailer.toLowerCase() === "target")
            && formData.get("targetRaffleEnabled") === "on",
          loginEmail: logins[0].loginEmail,
          retailerLogins: logins,
          imapHost: editingAccount?.imapHost ?? null,
          imapPort: editingAccount?.imapPort ?? 993,
          imapSecurity: editingAccount?.imapSecurity ?? "SSL/TLS",
          status: editingAccount?.status ?? "active",
        };
        if (!accountFields.label) throw new Error("Enter an account label.");
        const saved = await sendJson<{ id: string }>(
          editingAccount ? `/api/aco-accounts/${editingAccount.id}` : "/api/aco-accounts",
          editingAccount ? "PATCH" : "POST",
          { ...(editingAccount ? accountBasePayload(editingAccount) : {}), ...accountFields },
        );
        if (saved.warning) warnings.push(saved.warning);
        if (!editingAccount) {
          // Retrying after a failed link step must edit the new account, not create another.
          await onRefresh();
          setEditor((current) => current ? { ...current, id: saved.data.id } : current);
        }
        const linked = await sendJson(`/api/aco-accounts/${saved.data.id}/links`, "PUT", {
          profileId: linkDraft.profileId || null,
          cardId: linkDraft.cardId || null,
          imapConfigId: linkDraft.imapConfigId || null,
          retailerCards: Object.fromEntries(
            Array.from(new Set(logins.map((login) => login.retailer)))
              .map((retailer) => [retailer, draftRetailerCard(retailer) || null]),
          ),
          retailerProfiles: Object.fromEntries(
            Array.from(new Set(logins.map((login) => login.retailer)))
              .map((retailer) => [retailer, draftRetailerProfile(retailer) || null]),
          ),
        });
        if (linked.warning) warnings.push(linked.warning);
      } else if (editor.section === "profiles") {
        const sameBilling = formData.get("billingSameAsShipping") === "on";
        if (!value("name")) throw new Error("Enter a profile name.");
        const profileValues = Object.fromEntries(profileFields.map((key) => {
          if (sameBilling && key.startsWith("billing")) return [key, null];
          if (key === "shippingAddr" || key === "billingAddr") {
            return [key, joinAddressLines(value(key), value(`${key}2`))];
          }
          return [key, nullable(key)];
        }));
        const saved = await sendJson(libraryUrl("profiles", editor.id), editor.id ? "PATCH" : "POST", {
          name: value("name"),
          billingSameAsShipping: sameBilling,
          ...profileValues,
        });
        if (saved.warning) warnings.push(saved.warning);
      } else if (editor.section === "imap") {
        const email = value("email");
        const port = Number(value("imapPort"));
        if (!/^\S+@\S+\.\S+$/.test(email) || !value("imapHost") || !value("imapSecurity") || !Number.isInteger(port) || port < 1 || port > 65535) {
          throw new Error("Enter a valid email, IMAP host, port, and security setting.");
        }
        const saved = await sendJson(libraryUrl("imap", editor.id), editor.id ? "PATCH" : "POST", {
          email,
          emailProvider: nullable("emailProvider"),
          imapHost: value("imapHost"),
          imapPort: port,
          imapSecurity: value("imapSecurity"),
          password: value("imapPassword") || undefined,
        });
        if (saved.warning) warnings.push(saved.warning);
      } else {
        const cardNumber = value("cardNumber").replace(/\D/g, "");
        const cvv = value("cvv");
        const expMonth = Number(value("expMonth"));
        const expYear = Number(value("expYear"));
        const replacingNumber = !editor.id || Boolean(cardNumber || cvv);
        if (!value("label") || !value("cardholderName") || !value("cardBrand") || expMonth < 1 || expMonth > 12 || !Number.isInteger(expYear)) {
          throw new Error("Enter a card name, cardholder, brand, and expiration.");
        }
        if (replacingNumber && (!/^\d{12,19}$/.test(cardNumber) || !/^\d{3,4}$/.test(cvv))) {
          throw new Error(editor.id ? "To replace the card number, enter both a valid card number and CVV." : "Enter a valid card number and CVV.");
        }
        const saved = await sendJson(libraryUrl("cards", editor.id), editor.id ? "PATCH" : "POST", {
          label: value("label"),
          cardholderName: value("cardholderName"),
          cardBrand: value("cardBrand"),
          expMonth,
          expYear,
          ...(replacingNumber ? { cardNumber, cvv } : {}),
        });
        if (saved.warning) warnings.push(saved.warning);
      }

      const savedSection = editor.section;
      const wasEdit = Boolean(editor.id);
      setEditor(null);
      await refreshAll();
      setStatus(`${itemLabels[savedSection]} ${wasEdit ? "updated" : "added"}.${warnings.length ? ` Warning: ${warnings.join(" ")}` : ""}`);
    } catch (error) {
      setEditorError(error instanceof Error ? error.message : "Could not save changes.");
    } finally {
      setSavingEditor(false);
    }
  }

  async function handleFile(file?: File) {
    setStatus(null);
    if (!file) return;
    try {
      const text = await file.text();
      const rows = parseCsv(text);
      const headers = Object.keys(rows[0] ?? {});
      const missing = csvRequired[section].filter((column) => !headers.includes(column));
      const unknown = headers.filter((column) => !csvColumns[section].includes(column));
      if (missing.length || unknown.length) {
        throw new Error([
          missing.length ? `Missing columns: ${missing.join(", ")}.` : "",
          unknown.length ? `Unknown columns: ${unknown.join(", ")}.` : "",
        ].filter(Boolean).join(" "));
      }
      if (section === "profiles" && !headers.some((header) => header !== "profileName")) {
        throw new Error("Add at least one profile field to the CSV.");
      }
      setImportState({ rows, error: null, fileName: file.name });
    } catch (error) {
      setImportState({ rows: [], error: error instanceof Error ? error.message : "Could not read this CSV.", fileName: file.name });
    }
  }

  async function patchAccount(account: AcoAccount, fields: Record<string, unknown>) {
    return sendJson(`/api/aco-accounts/${account.id}`, "PATCH", { ...accountBasePayload(account), ...fields });
  }

  async function importRows() {
    setImporting(true);
    setStatus(null);
    const errors: string[] = [];
    const warnings: string[] = [];
    let imported = 0;
    let createdAccounts = 0;
    const assertNoPlaceholders = (row: CsvRow) => {
      if (Object.values(row).some((value) => value.toUpperCase().includes("REPLACE_ME"))) {
        throw new Error("Replace all REPLACE_ME example values before importing this row.");
      }
    };
    try {
      if (section === "accounts") {
        const grouped = new Map<string, { account: AcoAccount | null; sourceReference: string; rows: CsvRow[] }>();
        for (const row of importState.rows) {
          try {
            assertNoPlaceholders(row);
            const sourceReference = clean(row.accountNumber);
            if (!sourceReference) throw new Error("Account number is required.");
            const number = Number(sourceReference);
            const account = Number.isInteger(number) && number > 0
              ? accounts.find((entry) => entry.accountNumber === number) ?? null
              : null;
            if (!clean(row.retailer) || !/^\S+@\S+\.\S+$/.test(clean(row.loginEmail))) throw new Error("Retailer and valid loginEmail are required.");
            const key = account ? `existing:${account.id}` : `new:${sourceReference.toLowerCase()}`;
            const group = grouped.get(key) ?? { account, sourceReference, rows: [] };
            group.rows.push(row);
            grouped.set(key, group);
          } catch (error) {
            errors.push(`CSV row ${importState.rows.indexOf(row) + 2}: ${error instanceof Error ? error.message : "Invalid row."}`);
          }
        }
        const profileIds = new Map(profiles.map((profile) => [profile.name.toLowerCase(), profile.id]));
        const cardIds = new Map(cards.map((card) => [card.label.toLowerCase(), card.id]));
        const imapIds = new Map(imapConfigs.map((config) => [config.email.toLowerCase(), config.id]));

        for (const { account, sourceReference, rows } of grouped.values()) {
          const logins: Array<Partial<LoginDraft> & Pick<LoginDraft, "retailer" | "loginEmail" | "enabled">> =
            account?.retailerLogins.map(({ retailer, loginEmail, enabled }) => ({ retailer, loginEmail, enabled })) ?? [];
          for (const row of rows) {
            const retailer = clean(row.retailer);
            const current = logins.find((entry) => entry.retailer.toLowerCase() === retailer.toLowerCase());
            const next = {
              retailer,
              loginEmail: clean(row.loginEmail),
              loginPassword: clean(row.loginPassword) || undefined,
              enabled: row.enabled ? row.enabled.toLowerCase() === "true" : current?.enabled ?? true,
              region: clean(row.region) || undefined,
              authenticatorKey: clean(row.authenticatorKey) || undefined,
              accountType: clean(row.accountType).toLowerCase() || undefined,
              cvv: clean(row.cvv) || undefined,
            };
            if (current) Object.assign(current, next);
            else logins.push(next);
          }
          try {
            const links: Record<string, unknown> = {};
            const linkErrors: string[] = [];
            const resolveLink = (column: string, ids: Map<string, string>, key: string, label: string) => {
              const name = rows.map((row) => clean(row[column])).find(Boolean);
              if (!name) return;
              const id = ids.get(name.toLowerCase());
              if (!id) {
                linkErrors.push(`${label} "${name}" was not found. Create it in its tab first.`);
                return;
              }
              links[key] = id;
            };
            resolveLink("profileName", profileIds, "profileId", "Profile");
            resolveLink("defaultCardName", cardIds, "cardId", "Card");
            resolveLink("imapEmail", imapIds, "imapConfigId", "IMAP inbox");
            const retailerCards: Record<string, string> = {};
            for (const row of rows) {
              const name = clean(row.retailerCardName);
              if (!name) continue;
              const id = cardIds.get(name.toLowerCase());
              if (!id) {
                linkErrors.push(`Card "${name}" was not found. Create it in its tab first.`);
                continue;
              }
              retailerCards[clean(row.retailer)] = id;
            }
            if (Object.keys(retailerCards).length) links.retailerCards = retailerCards;
            if (account && linkErrors.length) throw new Error(linkErrors.join(" "));

            let targetAccount = account;
            if (targetAccount) {
              await patchAccount(targetAccount, { retailerLogins: logins });
            } else {
              const primaryLogin = logins[0];
              const accountLabel = /^\d+$/.test(sourceReference)
                ? `${primaryLogin.retailer} #${sourceReference}`
                : sourceReference;
              const created = await sendJson<AcoAccount>("/api/aco-accounts", "POST", {
                label: accountLabel,
                retailer: primaryLogin.retailer,
                loginEmail: primaryLogin.loginEmail,
                retailerLogins: logins,
              });
              targetAccount = created.data;
              createdAccounts += 1;
              if (created.warning) warnings.push(`${targetAccount.botProfileName}: ${created.warning}`);
              if (linkErrors.length) warnings.push(`${targetAccount.botProfileName}: ${linkErrors.join(" ")}`);
            }
            if (Object.keys(links).length) {
              const linked = await sendJson(`/api/aco-accounts/${targetAccount.id}/links`, "PUT", links);
              if (linked.warning) warnings.push(`${targetAccount.botProfileName}: ${linked.warning}`);
            }
            imported += rows.length;
          } catch (error) {
            const label = account ? `Account #${account.accountNumber}` : `Account reference "${sourceReference}"`;
            errors.push(`${label}: ${error instanceof Error ? error.message : "Could not import account."}`);
          }
        }
      } else {
        const knownProfiles = new Map(profiles.map((profile) => [profile.name.toLowerCase(), profile]));
        const knownCards = new Map(cards.map((card) => [card.label.toLowerCase(), card]));
        const knownImap = new Map(imapConfigs.map((config) => [config.email.toLowerCase(), config]));

        for (const [index, row] of importState.rows.entries()) {
          try {
            assertNoPlaceholders(row);
            let warning: string | null | undefined;
            if (section === "profiles") {
              const name = clean(row.profileName);
              if (!name) throw new Error("profileName is required.");
              const existing = knownProfiles.get(name.toLowerCase());
              const billingSameValue = clean(row.billingSameAsShipping).toLowerCase();
              const importedProfileFields = Object.fromEntries(profileFields.map((key) => {
                if (key === "shippingAddr" || key === "billingAddr") {
                  const currentAddress = splitAddressLines(existing?.[key]);
                  const line1 = row[key] === undefined ? currentAddress.line1 : row[key];
                  const line2Key = `${key}2`;
                  const line2 = row[line2Key] === undefined ? currentAddress.line2 : row[line2Key];
                  return [key, joinAddressLines(line1, line2)];
                }
                return [key, row[key] === undefined ? existing?.[key] ?? null : toNullable(row[key])];
              }));
              const saved = await sendJson<AcoProfileEntry>(libraryUrl("profiles", existing?.id), existing ? "PATCH" : "POST", {
                name: existing?.name ?? name,
                billingSameAsShipping: billingSameValue ? billingSameValue === "true" : existing?.billingSameAsShipping ?? true,
                ...importedProfileFields,
              });
              knownProfiles.set(name.toLowerCase(), saved.data);
              warning = saved.warning;
            } else if (section === "imap") {
              const email = clean(row.email);
              const port = Number(row.imapPort);
              if (!/^\S+@\S+\.\S+$/.test(email) || !Number.isInteger(port) || port < 1 || port > 65535) {
                throw new Error("Enter a valid email and IMAP port (1-65535).");
              }
              const existing = knownImap.get(email.toLowerCase());
              const emailProvider = row.emailProvider === undefined ? existing?.emailProvider ?? null : toNullable(row.emailProvider);
              const imapHost = clean(row.imapHost) || imapHostForProvider(emailProvider) || existing?.imapHost || "";
              if (!imapHost) throw new Error("Enter an imapHost, or a known emailProvider to fill it in.");
              const saved = await sendJson<AcoImapConfigEntry>(libraryUrl("imap", existing?.id), existing ? "PATCH" : "POST", {
                email,
                emailProvider,
                imapHost,
                imapPort: port,
                imapSecurity: clean(row.imapSecurity),
                password: clean(row.password) || undefined,
              });
              knownImap.set(email.toLowerCase(), saved.data);
              warning = saved.warning;
            } else {
              const name = clean(row.cardName);
              const expMonth = Number(row.expMonth);
              const expYear = Number(row.expYear);
              if (!name) throw new Error("cardName is required.");
              if (!/^\d{12,19}$/.test(row.cardNumber.replace(/\D/g, "")) || expMonth < 1 || expMonth > 12 || !Number.isInteger(expYear) || !row.cvv.trim()) {
                throw new Error("Enter a valid card number, expiration, and CVV.");
              }
              const existing = knownCards.get(name.toLowerCase());
              const saved = await sendJson<AcoCardEntry>(libraryUrl("cards", existing?.id), existing ? "PATCH" : "POST", {
                label: existing?.label ?? name,
                cardholderName: clean(row.cardholderName),
                cardBrand: clean(row.cardBrand),
                cardNumber: row.cardNumber.replace(/\D/g, ""),
                expMonth,
                expYear,
                cvv: clean(row.cvv),
              });
              knownCards.set(name.toLowerCase(), saved.data);
              warning = saved.warning;
            }
            if (warning) warnings.push(`CSV row ${index + 2}: ${warning}`);
            imported += 1;
          } catch (error) {
            errors.push(`CSV row ${index + 2}: ${error instanceof Error ? error.message : "Import failed."}`);
          }
        }
      }

      await refreshAll();
      setStatus(`${imported} row${imported === 1 ? "" : "s"} imported${createdAccounts ? `; created ${createdAccounts} account${createdAccounts === 1 ? "" : "s"}` : ""}${errors.length ? `; ${errors.length} row${errors.length === 1 ? "" : "s"} need attention` : " successfully"}.${warnings.length ? ` Warning: ${warnings.join(" ")}` : ""}`);
      setImportState((current) => ({ ...current, rows: [] }));
      if (fileRef.current) fileRef.current.value = "";
    } finally {
      setImporting(false);
    }
    if (errors.length) setImportState((current) => ({ ...current, error: errors.slice(0, 8).join("\n") }));
  }

  const setupIssues = accounts.flatMap((account) => {
    const issues: Array<{ section: Section; targetId: string; message: string }> = [];
    const validLogins = account.retailerLogins.filter((login) => login.enabled && /^\S+@\S+\.\S+$/.test(login.loginEmail));
    if (validLogins.length === 0) issues.push({ section: "accounts", targetId: account.id, message: "Add an enabled retailer login with a valid email." });

    const profile = account.profileId ? profileById.get(account.profileId) : undefined;
    if (!account.profileId) {
      issues.push({ section: "accounts", targetId: account.id, message: "Link a shipping profile." });
    } else if (profile) {
      const missingProfileFields = [
        [profile.shippingName, "shipping name"],
        [profile.shippingAddr, "shipping address"],
        [profile.shippingCity, "shipping city"],
        [profile.shippingState, "shipping state"],
        [profile.shippingZip, "shipping ZIP"],
      ].filter(([value]) => !value).map(([, label]) => label);
      if (missingProfileFields.length) {
        issues.push({ section: "profiles", targetId: profile.id, message: `Complete profile "${profile.name}": ${missingProfileFields.join(", ")}.` });
      }
    }

    const linkedRetailers = new Set((account.retailerCards ?? []).map((card) => card.retailer.toLowerCase()));
    const missingCardRetailers = (account.retailerLogins.length ? account.retailerLogins : [{ retailer: account.retailer, enabled: true }])
      .filter((login) => login.enabled && !linkedRetailers.has(login.retailer.toLowerCase()));
    if (!account.cardId && account.id in cardByAccount && !cardByAccount[account.id] && missingCardRetailers.length) {
      issues.push({ section: "accounts", targetId: account.id, message: "Link a card." });
    }

    const imap = account.imapConfigId ? imapById.get(account.imapConfigId) : undefined;
    const requiresImap = (account.retailerLogins.length ? account.retailerLogins : [{ retailer: account.retailer, enabled: true }])
      .some((login) => login.enabled && !["mattel", "amazon"].includes(login.retailer.trim().toLowerCase()));
    if (requiresImap && !account.imapConfigId) {
      issues.push({ section: "accounts", targetId: account.id, message: "Link an IMAP inbox; IMAP sync and verification emails are unavailable." });
    } else if (requiresImap && imap && !imap.passwordSet) {
      issues.push({ section: "imap", targetId: imap.id, message: `IMAP inbox ${imap.email} has no saved password.` });
    }

    return issues.map((issue) => ({ ...issue, account }));
  });

  const notLinked = <span className="text-[#FFDB79]">Not linked</span>;
  const thClass = "bg-[#18181F] px-3 py-3 text-xs font-medium text-[#9C9AAE]";
  const iconButtonClass = "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded border border-transparent text-[#9C9AAE] hover:border-[#2C2D3A] hover:bg-[#101014] hover:text-white disabled:cursor-not-allowed disabled:opacity-40";

  function libraryActions(kind: LibrarySection, id: string, name: string, linkedCount: number) {
    const profile = kind === "profiles" ? profiles.find((entry) => entry.id === id) : undefined;
    return (
      <div className="flex gap-2">
        <button type="button" aria-label={`Edit ${name}`} title="Edit" onClick={() => openEditor(kind, id)} className={iconButtonClass}><Pencil className="h-4 w-4" /></button>
        {profile ? (
          <button
            type="button"
            aria-label={`Copy ${name}`}
            title="Copy profile"
            disabled={duplicatingProfileId === id}
            onClick={() => void duplicateProfile(profile)}
            className={iconButtonClass}
          >
            {duplicatingProfileId === id ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Copy className="h-4 w-4" />}
          </button>
        ) : null}
        <button
          type="button"
          aria-label={`Delete ${name}`}
          title={linkedCount ? "Unlink from all accounts before deleting" : undefined}
          disabled={linkedCount > 0 || deletingId === id}
          onClick={() => void deleteEntry(kind, id, name)}
          className={iconButtonClass}
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
    );
  }

  function linkedAccountsCell(linked: LinkedAccountRef[]) {
    return linked.length ? linkedAccountsLabel(linked) : <span className="text-[#605E72]">None</span>;
  }

  const attentionAccountIds = new Set(setupIssues.map((issue) => issue.account.id));
  const matchesSearch = (...values: Array<string | null | undefined>) => values.filter(Boolean).join(" ").toLowerCase().includes(search.trim().toLowerCase());
  const filteredAccounts = accounts.filter((account) =>
    matchesSearch(account.label, account.botProfileName, String(account.accountNumber), account.email, ...account.retailerLogins.flatMap((login) => [login.retailer, login.loginEmail])) &&
    (!retailerFilter || (account.retailerLogins.length ? account.retailerLogins : [{ retailer: account.retailer }]).some((login) => login.retailer.toLowerCase() === retailerFilter.toLowerCase())) &&
    (!statusFilter || (statusFilter === "attention" ? attentionAccountIds.has(account.id) : account.status === statusFilter)),
  );
  const filteredProfiles = profiles.filter((profile) => matchesSearch(profile.name, profile.shippingName, profile.shippingCity, profile.shippingState, profile.shippingZip, profile.shippingAddr));
  const filteredCards = cards.filter((card) => matchesSearch(card.label, card.cardBrand, card.last4, card.cardholderName));
  const filteredImap = imapConfigs.filter((config) => matchesSearch(config.email, config.emailProvider, config.imapHost));
  const sectionCounts = { accounts: accounts.length, profiles: profiles.length, cards: cards.length, imap: imapConfigs.length };
  const filteredCounts = { accounts: filteredAccounts.length, profiles: filteredProfiles.length, cards: filteredCards.length, imap: filteredImap.length };
  const emptyMessage = filteredCounts[section] === 0 ? sectionCounts[section] ? "No matching records." : `No ${section === "imap" ? "IMAP inboxes" : section} yet.` : null;
  const pokemonCenterUsagePercent = maxPokemonCenterProfiles > 0
    ? Math.min(100, (totalPokemonCenterProfiles / maxPokemonCenterProfiles) * 100)
    : 0;
  const pokemonCenterSlotsRemaining = Math.max(0, managedPokemonCenterLimit - managedPokemonCenterProfiles);

  return (
    <div className={`${styles.workspace} space-y-6`}>
      <header className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="font-heading text-2xl font-semibold sm:text-3xl">Accounts</h1>
          <div className="mt-3 flex flex-wrap gap-4 text-xs text-[#9C9AAE]"><span>{accounts.length} accounts</span><span className="border-l border-[#2C2D3A] pl-4">{accounts.length - attentionAccountIds.size} complete</span>{attentionAccountIds.size > 0 ? <span className="border-l border-[#2C2D3A] pl-4 text-[#FFDB79]">{attentionAccountIds.size} need attention</span> : null}</div>
          {!loading ? (
            <div className="mt-5 w-full max-w-sm space-y-2" aria-label="Pokémon Center profile capacity">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <p className="text-sm font-semibold text-[#DDF8FF]">Pokémon Center profiles</p>
                <p className="font-heading text-lg font-bold tabular-nums text-white">
                  {totalPokemonCenterProfiles}<span className="ml-1 text-sm font-medium text-[#A9B8CE]">/ {maxPokemonCenterProfiles} used</span>
                </p>
              </div>
              <div
                className="h-1.5 overflow-hidden rounded-full bg-[#202737]"
                role="progressbar"
                aria-label="Pokémon Center profiles used"
                aria-valuemin={0}
                aria-valuemax={maxPokemonCenterProfiles}
                aria-valuenow={Math.min(totalPokemonCenterProfiles, maxPokemonCenterProfiles)}
                aria-valuetext={`${totalPokemonCenterProfiles} of ${maxPokemonCenterProfiles} profiles used`}
              >
                <div
                  className="h-full rounded-full bg-[#2F5BFF] transition-[width] duration-700 ease-out"
                  style={{ width: `${pokemonCenterUsagePercent}%` }}
                />
              </div>
              <p className="text-sm font-medium text-[#A9B8CE]">
                {pokemonCenterSlotsRemaining} {pokemonCenterSlotsRemaining === 1 ? "profile" : "profiles"} available
              </p>
            </div>
          ) : null}
        </div>
      </header>

      <AccountPullActivity data={pullsData} error={Boolean(pullsError)} onRefresh={mutatePulls} />

      {!loading && !loadError && librariesLoaded ? (
        <details className="border-y border-[#2C2D3A] py-3">
          <summary className="flex cursor-pointer flex-wrap items-baseline justify-between gap-2">
            <span className="text-sm font-medium">Setup readiness</span>
            <p className={`text-xs ${setupIssues.length ? "text-[#FFDB79]" : "text-[#4ADE80]"}`}>
              {setupIssues.length ? `${setupIssues.length} item${setupIssues.length === 1 ? "" : "s"} need attention` : "All linked setup details are complete"}
            </p>
          </summary>
          {setupIssues.length ? (
            <ul className="mt-3 divide-y divide-[#3A3320]">
              {setupIssues.map((issue, index) => (
                <li key={`${issue.account.id}-${issue.section}-${index}`} className="flex flex-col gap-2 py-2 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-sm text-[#F2F1F6]"><span className="text-[#FFDB79]">#{issue.account.accountNumber} {issue.account.label}:</span> {issue.message}</p>
                  <button type="button" onClick={() => { setSection(issue.section); openEditor(issue.section, issue.targetId); }} className="shrink-0 rounded-md border border-[#6B5928] px-3 py-1.5 text-xs font-medium text-[#FFDB79] hover:bg-[#332A14]">
                    Resolve in {sectionLabels[issue.section]}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </details>
      ) : null}

      <nav aria-label="Account sections" role="tablist" className={styles.sectionTabs}>
        {(Object.keys(sectionLabels) as Section[]).map((key) => {
          const Icon = sectionIcons[key];
          return <button key={key} id={`workspace-tab-${key}`} type="button" role="tab" aria-selected={section === key} aria-controls="account-workspace-panel" tabIndex={section === key ? 0 : -1} onClick={() => selectSection(key)} onKeyDown={(event) => {
            if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
            event.preventDefault(); const keys = Object.keys(sectionLabels) as Section[];
            const next = event.key === "Home" ? keys[0] : event.key === "End" ? keys.at(-1)! : keys[(keys.indexOf(key) + (event.key === "ArrowRight" ? 1 : -1) + keys.length) % keys.length];
            selectSection(next); document.getElementById(`workspace-tab-${next}`)?.focus();
          }}><Icon aria-hidden="true" className="h-4 w-4" />{sectionLabels[key]}<span>{sectionCounts[key]}</span></button>;
        })}
      </nav>

      <section id="account-workspace-panel" role="tabpanel" aria-labelledby={`workspace-tab-${section}`} className="space-y-4">
        <div className={styles.toolbar}>
          <div className={styles.filters}>
            <label className={styles.search}><Search aria-hidden="true" className="h-4 w-4 shrink-0" /><input type="search" aria-label={`Search ${sectionLabels[section]}`} placeholder={`Search ${section === "imap" ? "inboxes" : section}...`} value={search} onChange={(event) => setSearch(event.target.value)} /></label>
            {section === "accounts" ? <><select aria-label="Retailer filter" value={retailerFilter} onChange={(event) => setRetailerFilter(event.target.value)}><option value="">All retailers</option>{retailerChoices.map((retailer) => <option key={retailer} value={retailer}>{retailer}</option>)}</select><select aria-label="Status filter" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="">All statuses</option><option value="active">Active</option><option value="locked">Locked</option><option value="banned">Banned</option><option value="attention">Needs attention</option></select></> : null}
          </div>
          <div className={styles.toolbarActions}>
            {section === "cards" ? (
              <button type="button" disabled={importingCards} onClick={() => void importExistingCards()} className="inline-flex items-center gap-2 rounded-md border border-[#2C2D3A] px-3 py-2 text-sm text-[#9C9AAE] hover:text-[#F2F1F6] disabled:opacity-60">
                {importingCards ? <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" /> : <Upload aria-hidden="true" className="h-4 w-4" />}
                Import existing account cards
              </button>
            ) : null}
            <button type="button" aria-label="Download CSV template" title="Download CSV template. Replace the REPLACE_ME example values before importing." onClick={() => downloadTemplate(section)} className={iconButtonClass}>
              <Download aria-hidden="true" className="h-4 w-4" />
            </button>
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-[#2C2D3A] px-3 py-2 text-sm text-[#9C9AAE] hover:text-white focus-within:ring-2 focus-within:ring-[#2F5BFF]">
              <FileUp aria-hidden="true" className="h-4 w-4" /> Import CSV
              <input ref={fileRef} type="file" accept=".csv,text/csv" className="sr-only" onChange={(event) => void handleFile(event.target.files?.[0])} />
            </label>
            <button type="button" onClick={() => openEditor(section)} className="inline-flex items-center gap-2 rounded-md bg-[#2F5BFF] px-3 py-2 text-sm font-medium text-white hover:bg-[#2448D8]">
              <Plus aria-hidden="true" className="h-4 w-4" />Add {itemLabels[section].toLowerCase()}
            </button>
          </div>
        </div>

        {status ? <p role="status" className="text-sm text-[#4ADE80]">{status}</p> : null}
        {actionError ? <p role="alert" className="text-sm text-[#FF5D5D]">{actionError}</p> : null}
        {loadError ? <p role="alert" className="text-sm text-[#FF5D5D]">Failed to load account data.</p> : null}
        {libraryError ? <p role="alert" className="text-sm text-[#FF5D5D]">Failed to load profiles, cards, or IMAP inboxes.</p> : null}
        {importState.error ? <pre role="alert" className="whitespace-pre-wrap rounded-md border border-[#FF5D5D]/30 bg-[#2A1317] p-3 text-xs text-[#FFC0C0]">{importState.error}</pre> : null}

        {editor ? (
          <div className={styles.overlay} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closeEditor(); }} onKeyDown={(event) => {
            if (event.key === "Escape") { event.preventDefault(); closeEditor(); }
            if (event.key === "Tab") {
              const controls = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex="0"]') ?? []).filter((control) => control.getClientRects().length > 0);
              const first = controls[0];
              const last = controls.at(-1);
              if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) { event.preventDefault(); last?.focus(); }
              else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialogRef.current)) { event.preventDefault(); first?.focus(); }
            }
          }}>
            <section ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="modular-editor-title" className={styles.drawer}>
              <div className={styles.editorHeader}>
                <div>
                  <h3 id="modular-editor-title" className="font-heading text-xl font-semibold">{editor.id ? "Edit" : "Add"} {itemLabels[editor.section].toLowerCase()}</h3>
                  <p className="mt-2 break-words text-xs text-[#9C9AAE]">{editingAccount ? `#${editingAccount.accountNumber} / ${editingAccount.botProfileName}` : editingProfile?.name ?? editingCard?.label ?? editingImap?.email ?? `New ${itemLabels[editor.section].toLowerCase()}`}</p>
                </div>
                <button type="button" aria-label="Close editor" title="Close editor" disabled={savingEditor} onClick={closeEditor} className="rounded-md p-2 text-[#9C9AAE] hover:bg-[#101014] hover:text-white"><X className="h-4 w-4" /></button>
              </div>

              {editor.section === "accounts" ? (
                <nav className={styles.editorTabs} role="tablist" aria-label="Account settings">
                  {([ ["account", "Account", Settings2], ["logins", "Retailer logins", KeyRound], ["links", "Linked setup", Link2] ] as const).map(([key, label, Icon]) => (
                    <button key={key} id={`editor-tab-${key}`} type="button" role="tab" aria-selected={editorTab === key} aria-controls={`editor-panel-${key}`} tabIndex={editorTab === key ? 0 : -1} onClick={() => setEditorTab(key)} onKeyDown={(event) => {
                      const tabs: EditorTab[] = ["account", "logins", "links"];
                      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
                      event.preventDefault();
                      const next = event.key === "Home" ? tabs[0] : event.key === "End" ? tabs[2] : tabs[(tabs.indexOf(key) + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length];
                      setEditorTab(next);
                      document.getElementById(`editor-tab-${next}`)?.focus();
                    }}><Icon aria-hidden="true" className="h-4 w-4" />{label}{key === "logins" ? <span className="text-xs text-[#605E72]">{loginDrafts.length}</span> : null}</button>
                  ))}
                </nav>
              ) : null}
              <form noValidate onSubmit={(event) => void submitEditor(event)} onChange={() => setEditorDirty(true)} className={styles.editorForm}>
                <div className={`${styles.editorBody} space-y-4`}>
                {editor.section !== "accounts" && editingLinks.length ? (
                  <p className="rounded-md border border-[#2F5BFF]/30 bg-[#111A33] px-3 py-2 text-xs text-[#AFC2FF]">
                    Linked to {editingLinks.join(", ")}. Saving updates every linked account.
                  </p>
                ) : null}

                {editor.section === "accounts" ? (
                  <>
                    <div data-editor-panel="account" id="editor-panel-account" role="tabpanel" aria-labelledby="editor-tab-account" hidden={editorTab !== "account"} className="space-y-5">
                    <div className={styles.sectionHeading}><h4>Account settings</h4>{editingAccount ? <span className={styles.statusBadge} data-state={editingAccount.status}>{editingAccount.status}</span> : null}</div>
                    {field("Account label", "label", editingAccount?.label ?? "", "text", true)}
                    <label className={styles.checkoutSetting}><span>Only one checkout</span><input className={styles.switch} type="checkbox" name="onlyOneCheckout" defaultChecked={editingAccount?.onlyOneCheckout ?? true} /></label>
                    <div className={styles.summaryLinks}><p>Default setup</p>{([
                      ["Shipping profile", MapPin, profileById.get(linkDraft.profileId)?.name ?? "Not linked"],
                      ["Payment card", CreditCard, cardById.get(linkDraft.cardId) ? cardSummary(cardById.get(linkDraft.cardId)!) : editingAccount && cardByAccount[editingAccount.id] ? `Card ending in ${cardByAccount[editingAccount.id]?.last4 ?? "----"} (not from library)` : "Not linked"],
                      ["IMAP inbox", Mail, imapById.get(linkDraft.imapConfigId)?.email ?? "Not linked"],
                    ] as const).map(([label, Icon, value]) => <button key={label} type="button" onClick={() => setEditorTab("links")}><Icon aria-hidden="true" className="h-4 w-4" /><div><small>{label}</small><span>{value}</span></div><ChevronRight aria-hidden="true" className="h-4 w-4" /></button>)}</div>
                    </div>
                    <div data-editor-panel="logins" id="editor-panel-logins" role="tabpanel" aria-labelledby="editor-tab-logins" hidden={editorTab !== "logins"} className="space-y-2">
                      <div className={styles.sectionHeading}><h4>Retailer credentials</h4><button type="button" onClick={() => { setEditorDirty(true); setLoginDrafts((current) => [...current, { retailer: "", loginEmail: "", loginPassword: "", enabled: true }]); }} className="inline-flex items-center gap-1.5 rounded-md border border-[#2C2D3A] px-3 py-2 text-xs text-[#9C9AAE] hover:text-white"><Plus aria-hidden="true" className="h-3.5 w-3.5" />Add login</button></div>
                      {loginDrafts.map((login, index) => (
                        <article key={index} className={styles.loginRow}>
                          <div className={styles.loginHeader}><span><Store aria-hidden="true" className="h-4 w-4 text-[#9C9AAE]" />{login.retailer || "New retailer"}</span><div className={styles.loginControls}><label><input className={styles.switch} type="checkbox" checked={login.enabled} onChange={(event) => updateLoginDraft(index, "enabled", event.target.checked)} />Enabled</label>{loginDrafts.length > 1 ? <button type="button" aria-label={`Remove ${login.retailer || "retailer"} login`} title="Remove login" onClick={() => { setEditorDirty(true); setVisiblePasswords(new Set()); setLoginDrafts((current) => current.filter((_, rowIndex) => rowIndex !== index)); }} className={iconButtonClass}><Trash2 className="h-4 w-4" /></button> : null}</div></div>
                          <div className={styles.loginBody}><div className="grid gap-4 sm:grid-cols-2">
                            <label className="grid min-w-0 gap-1.5 text-xs text-[#9C9AAE]"><span>Retailer</span><select required value={login.retailer} onChange={(event) => updateLoginDraft(index, "retailer", event.target.value)} className="min-w-0 rounded-md border border-[#2C2D3A] bg-[#101014] px-3 py-2 text-sm text-[#F2F1F6]"><option value="">Select retailer</option>{retailerChoices.map((retailer) => <option key={retailer} value={retailer}>{retailer}</option>)}</select></label>
                            <label className="grid min-w-0 gap-1.5 text-xs text-[#9C9AAE]"><span>Login email</span><input required type="email" autoComplete="off" value={login.loginEmail} onChange={(event) => updateLoginDraft(index, "loginEmail", event.target.value)} className="min-w-0 rounded-md border border-[#2C2D3A] bg-[#101014] px-3 py-2 text-sm text-[#F2F1F6]" /></label>
                          </div><details className={styles.passwordDetails} open={login.retailer.toLowerCase() === "amazon"}><summary><LockKeyhole aria-hidden="true" className="h-3.5 w-3.5" />Password<span>{editingAccount ? "Change password" : "Set password"}</span></summary><div className={styles.passwordInput}><label className="grid gap-1.5 text-xs text-[#9C9AAE]"><span>{login.loginPasswordSet ? "New password (blank keeps current)" : login.retailer.toLowerCase() === "amazon" ? "Password (required)" : "Password (optional)"}</span><input autoComplete="new-password" required={login.retailer.toLowerCase() === "amazon" && !login.loginPasswordSet} type={visiblePasswords.has(index) ? "text" : "password"} value={login.loginPassword} onChange={(event) => updateLoginDraft(index, "loginPassword", event.target.value)} className="min-w-0 rounded-md border border-[#2C2D3A] bg-[#101014] px-3 py-2 text-sm text-[#F2F1F6]" /></label><button type="button" aria-label={visiblePasswords.has(index) ? "Hide password" : "Show password"} title={visiblePasswords.has(index) ? "Hide password" : "Show password"} onClick={() => setVisiblePasswords((current) => { const next = new Set(current); if (next.has(index)) next.delete(index); else next.add(index); return next; })}>{visiblePasswords.has(index) ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button></div></details>
                            <AmazonLoginFields login={login} onChange={(changes) => { setEditorDirty(true); setLoginDrafts((current) => current.map((entry, rowIndex) => rowIndex === index ? { ...entry, ...changes } : entry)); }} />
                          </div>
                        </article>
                      ))}
                    </div>
                    <div data-editor-panel="links" id="editor-panel-links" role="tabpanel" aria-labelledby="editor-tab-links" hidden={editorTab !== "links"} className="space-y-3">
                      <div className={styles.sectionHeading}><h4>Default setup</h4></div>
                      <div className={styles.defaultLinks}>
                        <div>{linkSelect("Shipping profile", "profileId", profiles.map((profile) => ({ id: profile.id, label: profile.name })))}<p>{[profileById.get(linkDraft.profileId)?.shippingCity, profileById.get(linkDraft.profileId)?.shippingState].filter(Boolean).join(", ") || "Not linked"}</p></div>
                        <div>{linkSelect("Payment card", "cardId", cards.map((card) => ({ id: card.id, label: cardSummary(card) })))}<p>{cardById.get(linkDraft.cardId) ? `${String(cardById.get(linkDraft.cardId)!.expMonth).padStart(2, "0")}/${cardById.get(linkDraft.cardId)!.expYear}` : "Not linked"}</p></div>
                        <div>{linkSelect("IMAP inbox", "imapConfigId", imapConfigs.map((config) => ({ id: config.id, label: config.email })))}<p>{imapById.get(linkDraft.imapConfigId) ? `${imapById.get(linkDraft.imapConfigId)!.imapHost}:${imapById.get(linkDraft.imapConfigId)!.imapPort}` : "Not linked"}</p></div>
                      </div>
                      {draftRetailers.length ? (
                        <div className="border-t border-[#2C2D3A] pt-6">
                          <div className={styles.sectionHeading}><h4>Retailer overrides</h4><span className="text-xs text-[#9C9AAE]">Defaults unless specified</span></div>
                            {draftRetailers.map((retailer) => {
                              const current = editingAccount?.retailerCards?.find((card) => card.retailer.toLowerCase() === retailer.toLowerCase());
                              const selected = draftRetailerCard(retailer);
                              const selectedProfile = profileById.get(draftRetailerProfile(retailer) || linkDraft.profileId);
                              const selectedCard = cardById.get(selected || linkDraft.cardId);
                              return (
                                <div key={retailer.toLowerCase()} className={styles.overrideGrid}>
                                  <span>{retailer}</span>
                                  <label className="grid gap-1.5 text-xs text-[#9C9AAE]"><span>Shipping profile</span><select aria-label={`${retailer} shipping profile`} value={draftRetailerProfile(retailer)} onChange={(event) => setLinkDraft((draft) => ({ ...draft, retailerProfiles: { ...Object.fromEntries(Object.entries(draft.retailerProfiles).filter(([key]) => key.toLowerCase() !== retailer.toLowerCase())), [retailer]: event.target.value } }))} className="min-w-0 rounded-md border border-[#2C2D3A] bg-[#101014] px-3 py-2 text-sm text-[#F2F1F6]"><option value="">Use default profile</option>{profiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name}</option>)}</select><small>{[selectedProfile?.shippingCity, selectedProfile?.shippingState].filter(Boolean).join(", ") || "Not linked"}</small></label>
                                  <label className="grid gap-1.5 text-xs text-[#9C9AAE]"><span>Payment card</span>
                                  <select
                                    aria-label={`${retailer} payment card`}
                                    value={selected}
                                    onChange={(event) => setLinkDraft((draft) => ({
                                      ...draft,
                                      retailerCards: {
                                        ...Object.fromEntries(Object.entries(draft.retailerCards).filter(([key]) => key.toLowerCase() !== retailer.toLowerCase())),
                                        [retailer]: event.target.value,
                                      },
                                    }))}
                                    className="min-w-0 rounded-md border border-[#2C2D3A] bg-[#101014] px-3 py-2 text-sm text-[#F2F1F6]"
                                  >
                                    <option value="">{current && !current.cardId ? `Keep current (···· ${current.last4 ?? "----"}, not from library)` : "Use default card"}</option>
                                    {cards.map((card) => <option key={card.id} value={card.id}>{cardSummary(card)}</option>)}
                                  </select>
                                  <small>{current && !current.cardId && !selected ? `${current.cardBrand ?? "Card"} ···· ${current.last4 ?? "----"}` : selectedCard ? `${selectedCard.cardBrand} ···· ${selectedCard.last4}` : "Not linked"}</small>
                                  {current?.cardId && !selected ? <span className="text-[#FFDB79]">Unlinking removes the {retailer} card; the default card is used instead.</span> : null}
                                  </label>
                                  {retailer.toLowerCase() === "target" ? (
                                    <label className={`${styles.checkoutSetting} col-span-full`}><span>Use for Target raffle wins</span><input className={styles.switch} type="checkbox" name="targetRaffleEnabled" defaultChecked={editingAccount?.targetRaffleEnabled ?? false} /></label>
                                  ) : null}
                                </div>
                              );
                            })}
                        </div>
                      ) : null}
                      {editingAccount && !editingAccount.cardId && cardByAccount[editingAccount.id] ? (
                        <p className="text-xs text-[#FFDB79]">
                          This account has a default card ending in {cardByAccount[editingAccount.id]?.last4 ?? "----"} that isn&apos;t in your card library. Linking a library card replaces it.
                        </p>
                      ) : null}
                      {editingAccount && ((editingAccount.profileId && !linkDraft.profileId) || (editingAccount.cardId && !linkDraft.cardId) || (editingAccount.imapConfigId && !linkDraft.imapConfigId)) ? (
                        <p className="text-xs text-[#FFDB79]">Unlinking clears those details from this account.</p>
                      ) : null}
                    </div>
                  </>
                ) : null}

                {editor.section === "profiles" ? (
                  <>
                    {field("Profile name", "name", editingProfile?.name ?? "", "text", true)}
                    <div className="grid gap-3 sm:grid-cols-2">
                      {field("Shipping name", "shippingName", editingProfile?.shippingName ?? "")}
                      {field("Shipping phone", "shippingPhone", editingProfile?.shippingPhone ?? "", "tel")}
                      {field("Shipping address line 1", "shippingAddr", splitAddressLines(editingProfile?.shippingAddr).line1)}
                      {addressLine2Field("Shipping address line 2", "shippingAddr2", splitAddressLines(editingProfile?.shippingAddr).line2)}
                      {field("Shipping city", "shippingCity", editingProfile?.shippingCity ?? "")}
                      {field("Shipping state", "shippingState", editingProfile?.shippingState ?? "")}
                      {field("Shipping ZIP", "shippingZip", editingProfile?.shippingZip ?? "")}
                    </div>
                    <label className="flex items-center gap-2 text-sm text-[#9C9AAE]"><input type="checkbox" name="billingSameAsShipping" defaultChecked={editingProfile?.billingSameAsShipping ?? true} />Billing same as shipping</label>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {field("Billing name", "billingName", editingProfile?.billingName ?? "")}
                      {field("Billing phone", "billingPhone", editingProfile?.billingPhone ?? "", "tel")}
                      {field("Billing address line 1", "billingAddr", splitAddressLines(editingProfile?.billingAddr).line1)}
                      {addressLine2Field("Billing address line 2", "billingAddr2", splitAddressLines(editingProfile?.billingAddr).line2)}
                      {field("Billing city", "billingCity", editingProfile?.billingCity ?? "")}
                      {field("Billing state", "billingState", editingProfile?.billingState ?? "")}
                      {field("Billing ZIP", "billingZip", editingProfile?.billingZip ?? "")}
                    </div>
                  </>
                ) : null}

                {editor.section === "cards" ? (
                  <>
                    {field("Card name", "label", editingCard?.label ?? "", "text", true)}
                    <div className="grid gap-3 sm:grid-cols-2">
                      {field("Cardholder name", "cardholderName", editingCard?.cardholderName ?? "", "text", true)}
                      <label className="grid gap-1 text-xs text-[#9C9AAE]"><span>Card brand</span><select name="cardBrand" required defaultValue={editingCard?.cardBrand ?? ""} className="rounded-md border border-[#2C2D3A] bg-[#101014] px-3 py-2 text-sm text-[#F2F1F6]"><option value="">Select card brand</option>{CARD_BRAND_OPTIONS.map((brand) => <option key={brand} value={brand}>{brand}</option>)}</select></label>
                      {field(editingCard ? "New card number (blank keeps current)" : "Card number", "cardNumber", "", "text", !editingCard)}
                      {field("Expiration month", "expMonth", editingCard ? String(editingCard.expMonth) : "", "number", true)}
                      {field("Expiration year", "expYear", editingCard ? String(editingCard.expYear) : "", "number", true)}
                      {field(editingCard ? "New CVV (blank keeps current)" : "CVV", "cvv", "", "password", !editingCard)}
                    </div>
                    {editingCard ? <p className="text-xs text-[#9C9AAE]">Current card: {editingCard.cardBrand} ending in {editingCard.last4}.</p> : null}
                  </>
                ) : null}

                {editor.section === "imap" ? (
                  <div className="grid gap-3 sm:grid-cols-2">
                    {field("Email", "email", editingImap?.email ?? "", "email", true)}
                    <label className="grid gap-1 text-xs text-[#9C9AAE]"><span>Email provider</span><select
                        name="emailProvider"
                        defaultValue={editingImap?.emailProvider ?? ""}
                        onChange={(event) => {
                          const host = imapHostForProvider(event.target.value);
                          const hostInput = event.currentTarget.form?.elements.namedItem("imapHost");
                          if (host && hostInput instanceof HTMLInputElement) hostInput.value = host;
                        }}
                        className="rounded-md border border-[#2C2D3A] bg-[#101014] px-3 py-2 text-sm text-[#F2F1F6]"
                      ><option value="">Select provider</option>{providerChoices.map((provider) => <option key={provider} value={provider}>{provider}</option>)}</select></label>
                    {field("IMAP host", "imapHost", editingImap?.imapHost ?? "", "text", true)}
                    {field("Port", "imapPort", editingImap ? String(editingImap.imapPort) : "993", "number", true)}
                    {field("Security", "imapSecurity", editingImap?.imapSecurity ?? "SSL/TLS", "text", true)}
                    {field(editingImap ? "New password (blank keeps current)" : "Password", "imapPassword", "", "password")}
                  </div>
                ) : null}

                {editorError ? <p role="alert" className="rounded-md border border-[#FF5D5D]/30 bg-[#2A1317] p-3 text-sm text-[#FFC0C0]">{editorError}</p> : null}
                </div>
                <footer className={styles.editorFooter}>
                  <span>{editorDirty ? "Unsaved changes" : "No changes"}</span>
                  <button type="button" disabled={savingEditor} onClick={closeEditor} className="rounded-md border border-[#2C2D3A] px-3 py-2 text-sm text-[#9C9AAE]">Cancel</button>
                  <button type="submit" disabled={savingEditor || (!editorDirty && Boolean(editor.id))} className="rounded-md bg-[#2F5BFF] px-4 py-2 text-sm font-medium text-white disabled:opacity-50">{savingEditor ? "Saving..." : "Save changes"}</button>
                </footer>
              </form>
            </section>
          </div>
        ) : null}

        {importState.rows.length ? (
          <div className="space-y-3 rounded-md border border-[#2C2D3A] bg-[#18181F] p-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-[#F2F1F6]">{importState.fileName}: {importState.rows.length} rows ready</p>
              <button type="button" disabled={importing} onClick={() => void importRows()} className="inline-flex items-center gap-2 rounded-md bg-[#2F5BFF] px-3 py-2 text-sm font-medium text-white disabled:opacity-60">
                <Upload aria-hidden="true" className="h-4 w-4" /> {importing ? "Importing..." : "Import rows"}
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[540px] text-left text-xs">
                <thead><tr>{Object.keys(importState.rows[0]).map((key) => <th key={key} className="border-b border-[#2C2D3A] px-2 py-2 text-[#9C9AAE]">{key}</th>)}</tr></thead>
                <tbody>{importState.rows.slice(0, 5).map((row, index) => <tr key={index}>{Object.keys(importState.rows[0]).map((key) => <td key={key} className="max-w-48 truncate border-b border-[#2C2D3A] px-2 py-2">{csvPreviewValue(key, row[key])}</td>)}</tr>)}</tbody>
              </table>
              {importState.rows.length > 5 ? <p className="pt-2 text-xs text-[#9C9AAE]">Showing first 5 rows.</p> : null}
            </div>
          </div>
        ) : null}

        <div className={styles.tableWrap}>
          <table className={styles.dataTable} data-section={section} aria-label={sectionLabels[section]}>
            {section === "accounts" ? (
              <>
                <thead><tr>{["Account", "Retailer logins", "Profile", "Card", "IMAP", "Status", ""].map((value) => <th key={value} className={thClass}>{value}</th>)}</tr></thead>
                <tbody>
                  {filteredAccounts.map((account) => {
                    const profile = account.profileId ? profileById.get(account.profileId) : undefined;
                    const card = account.cardId ? cardById.get(account.cardId) : undefined;
                    const imap = account.imapConfigId ? imapById.get(account.imapConfigId) : undefined;
                    const unmanagedCard = account.cardId ? null : cardByAccount[account.id];
                    const retailerCards = account.retailerCards ?? [];
                    const logins = account.retailerLogins.length
                      ? account.retailerLogins
                      : [{ id: account.id, retailer: account.retailer, loginEmail: account.loginEmail ?? "", enabled: true }];
                    return (
                      <tr key={account.id} className="border-t border-[#2C2D3A] align-top">
                        <td className="px-3 py-3">
                          <div>#{account.accountNumber} · {account.label}</div>
                          <div className="text-xs text-[#605E72]">{account.botProfileName}</div>
                        </td>
                        <td className="px-3 py-3">
                          <ul className="space-y-1">
                            {logins.map((login) => (
                              <li key={login.id} className={login.enabled ? "" : "text-[#605E72]"}>
                                {login.retailer} · <span className="text-xs text-[#9C9AAE]">{login.loginEmail}</span>{login.enabled ? "" : " (disabled)"}
                                {(() => {
                                  const pull = latestAccountPull(pullsData?.latest ?? [], account.id, login.retailer);
                                  return pull ? <div className="text-xs text-[#8FB9FF]">Last pulled <time dateTime={pull.createdAt}>{new Date(pull.createdAt).toLocaleString()}</time></div> : null;
                                })()}
                              </li>
                            ))}
                          </ul>
                        </td>
                        <td className="px-3 py-3">
                          {profile ? (
                            <>
                              <button type="button" className={styles.linkButton} onClick={() => openEditor("profiles", profile.id)}>{profile.name}</button>
                              <div className="text-xs text-[#9C9AAE]">{[profile.shippingCity, profile.shippingState].filter(Boolean).join(", ") || "No shipping address"}</div>
                            </>
                          ) : notLinked}
                          {(account.retailerProfiles ?? []).length ? (
                            <ul className="mt-2 space-y-1 border-t border-[#2C2D3A] pt-2 text-xs">
                              {(account.retailerProfiles ?? []).map((entry) => (
                                <li key={entry.retailer}>
                                  <span className="text-[#605E72]">{entry.retailer}:</span> {profileById.get(entry.profileId)?.name ?? "Unknown profile"}
                                </li>
                              ))}
                            </ul>
                          ) : null}
                        </td>
                        <td className="px-3 py-3">
                          {card ? (
                            <>
                              <button type="button" className={styles.linkButton} onClick={() => openEditor("cards", card.id)}>{cardSummary(card)}</button>
                              <div className="text-xs tabular-nums text-[#9C9AAE]">{String(card.expMonth).padStart(2, "0")}/{card.expYear}</div>
                            </>
                          ) : unmanagedCard ? (
                            <>
                              <div className="text-[#9C9AAE]">Not from library</div>
                              <div className="text-xs text-[#9C9AAE]">{unmanagedCard.cardBrand ?? "Card"} ···· {unmanagedCard.last4 ?? "----"}</div>
                            </>
                          ) : notLinked}
                          {retailerCards.length ? (
                            <ul className="mt-2 space-y-1 border-t border-[#2C2D3A] pt-2 text-xs">
                              {retailerCards.map((retailerCard) => {
                                const linkedCard = retailerCard.cardId ? cardById.get(retailerCard.cardId) : undefined;
                                return (
                                  <li key={retailerCard.id}>
                                    <span className="text-[#605E72]">{retailerCard.retailer}:</span>{" "}
                                    {linkedCard
                                      ? <span>{linkedCard.label}</span>
                                      : <span className="text-[#9C9AAE]">{retailerCard.cardBrand ?? "Card"} ···· {retailerCard.last4 ?? "----"} (not from library)</span>}
                                  </li>
                                );
                              })}
                            </ul>
                          ) : null}
                        </td>
                        <td className="px-3 py-3">
                          {imap ? (
                            <>
                              <button type="button" className={styles.linkButton} onClick={() => openEditor("imap", imap.id)}>{imap.email}</button>
                              <div className={`text-xs ${imap.passwordSet ? "text-[#9C9AAE]" : "text-[#FFDB79]"}`}>{imap.passwordSet ? `${imap.imapHost}:${imap.imapPort}` : "No password saved"}</div>
                            </>
                          ) : notLinked}
                        </td>
                        <td className="px-3 py-3"><span className={styles.statusBadge} data-state={account.status !== "active" ? account.status : attentionAccountIds.has(account.id) ? "attention" : "active"}>{account.status !== "active" ? account.status : attentionAccountIds.has(account.id) ? "Needs setup" : "Active"}</span></td>
                        <td className="px-3 py-3">
                          <div className="flex gap-2">
                            <button type="button" aria-label={`Edit ${account.label}`} title="Edit" onClick={() => openEditor("accounts", account.id)} className={iconButtonClass}><Pencil className="h-4 w-4" /></button>
                            <button type="button" aria-label={`Delete ${account.label}`} title="Delete" disabled={deletingId === account.id} onClick={() => void deleteAccount(account)} className={iconButtonClass}>
                              {deletingId === account.id ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </>
            ) : null}
            {section === "profiles" ? (
              <>
                <thead><tr>{["Profile", "Shipping", "Billing", "Linked accounts", ""].map((value) => <th key={value} className={thClass}>{value}</th>)}</tr></thead>
                <tbody>
                  {filteredProfiles.map((profile) => (
                    <tr key={profile.id} className="border-t border-[#2C2D3A] align-top">
                      <td className="px-3 py-3">{profile.name}</td>
                      <td className="px-3 py-3"><div>{profile.shippingName || "Not set"}</div><div className="whitespace-pre-line text-xs text-[#9C9AAE]">{profile.shippingAddr}</div><div className="text-xs text-[#9C9AAE]">{[profile.shippingCity, profile.shippingState, profile.shippingZip].filter(Boolean).join(", ")}</div></td>
                      <td className="px-3 py-3">{profile.billingSameAsShipping ? "Same as shipping" : [profile.billingName, profile.billingAddr, profile.billingCity, profile.billingState, profile.billingZip].filter(Boolean).join(", ") || "Not set"}</td>
                      <td className="px-3 py-3">{profileLinkLabels(profile).join(", ") || <span className="text-[#605E72]">None</span>}</td>
                      <td className="px-3 py-3">{libraryActions("profiles", profile.id, profile.name, profileLinkLabels(profile).length)}</td>
                    </tr>
                  ))}
                </tbody>
              </>
            ) : null}
            {section === "cards" ? (
              <>
                <thead><tr>{["Card", "Details", "Expires", "Cardholder", "Linked accounts", ""].map((value) => <th key={value} className={thClass}>{value}</th>)}</tr></thead>
                <tbody>
                  {filteredCards.map((card) => (
                    <tr key={card.id} className="border-t border-[#2C2D3A] align-top">
                      <td className="px-3 py-3">{card.label}</td>
                      <td className="px-3 py-3">{card.cardBrand} ···· {card.last4}</td>
                      <td className="px-3 py-3">{card.expMonth}/{card.expYear}</td>
                      <td className="px-3 py-3">{card.cardholderName}</td>
                      <td className="px-3 py-3">{cardLinkLabels(card).join(", ") || <span className="text-[#605E72]">None</span>}</td>
                      <td className="px-3 py-3">{libraryActions("cards", card.id, card.label, card.accounts.length + card.retailerCards.length)}</td>
                    </tr>
                  ))}
                </tbody>
              </>
            ) : null}
            {section === "imap" ? (
              <>
                <thead><tr>{["Email", "Provider", "Server", "Linked accounts", "Last sync", "Connection", ""].map((value) => <th key={value} className={thClass}>{value}</th>)}</tr></thead>
                <tbody>
                  {filteredImap.map((config) => {
                    const result = imapTestResults[config.id];
                    const isTesting = testingImapId === config.id;
                    const lastSync = config.accounts
                      .map((account) => account.lastSyncAt)
                      .filter((value): value is string => Boolean(value))
                      .sort()
                      .at(-1);
                    return (
                      <tr key={config.id} className="border-t border-[#2C2D3A] align-top">
                        <td className="px-3 py-3">{config.email}</td>
                        <td className="px-3 py-3">{config.emailProvider ?? "Not set"}</td>
                        <td className="px-3 py-3">{config.imapHost}:{config.imapPort}</td>
                        <td className="px-3 py-3">{linkedAccountsCell(config.accounts)}</td>
                        <td className="px-3 py-3">{lastSync ? new Date(lastSync).toLocaleString() : "Never"}</td>
                        <td className="px-3 py-3">
                          <div className="space-y-1">
                            <button
                              type="button"
                              disabled={isTesting || !config.passwordSet}
                              title={config.passwordSet ? undefined : "Save a password first"}
                              onClick={() => void testImapConnection(config)}
                              className="inline-flex items-center gap-2 rounded-md border border-[#2C2D3A] px-3 py-1.5 text-xs text-[#F2F1F6] hover:border-[#4C79FF] disabled:cursor-not-allowed disabled:opacity-60"
                            >
                              {isTesting ? <LoaderCircle aria-hidden="true" className="h-3.5 w-3.5 animate-spin" /> : null}
                              {isTesting ? "Testing..." : "Test connection"}
                            </button>
                            {result ? (
                              <p role="status" aria-live="polite" className={`flex max-w-56 items-start gap-1 text-xs ${result.success ? "text-[#4ADE80]" : "text-[#FF9A9A]"}`}>
                                {result.success ? <CircleCheck aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" /> : <CircleX aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
                                <span>{result.message}</span>
                              </p>
                            ) : null}
                          </div>
                        </td>
                        <td className="px-3 py-3">{libraryActions("imap", config.id, config.email, config.accounts.length)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </>
            ) : null}
          </table>
          {loading || (section !== "accounts" && !librariesLoaded && !libraryError) ? <p className="p-5 text-sm text-[#9C9AAE]">Loading...</p> : null}
          {!loading && !loadError && librariesLoaded && emptyMessage ? <p className="p-5 text-sm text-[#9C9AAE]">{emptyMessage}</p> : null}
        </div>
        <footer className={styles.tableFooter}><span>{section === "cards" ? "Card numbers masked. CVVs never displayed." : section === "imap" ? "Passwords encrypted." : "Account workspace"}</span><span>{filteredCounts[section]} of {sectionCounts[section]} {section === "imap" ? "inboxes" : section}</span></footer>
      </section>
    </div>
  );
}
