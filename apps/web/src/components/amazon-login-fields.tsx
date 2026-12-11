"use client";

import type { RetailerLoginDraft } from "@/lib/dashboard";

export function AmazonLoginFields({ login, onChange }: {
  login: RetailerLoginDraft;
  onChange: (changes: Partial<RetailerLoginDraft>) => void;
}) {
  if (login.retailer.trim().toLowerCase() !== "amazon") return null;
  const inputClass = "min-w-0 rounded-md border border-[#2C2D3A] bg-[#101014] px-3 py-2 text-sm text-[#F2F1F6]";
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <label className="grid min-w-0 gap-1.5 text-xs text-[#9C9AAE]">
        <span>Region</span>
        <input required maxLength={80} value={login.region ?? "USA"} onChange={(event) => onChange({ region: event.target.value })} className={inputClass} />
      </label>
      <label className="grid min-w-0 gap-1.5 text-xs text-[#9C9AAE]">
        <span>Account type</span>
        <select required value={login.accountType ?? "personal"} onChange={(event) => onChange({ accountType: event.target.value })} className={inputClass}>
          <option value="personal">Personal</option>
          <option value="business">Business</option>
        </select>
      </label>
      <label className="grid min-w-0 gap-1.5 text-xs text-[#9C9AAE]">
        <span>2FA Authenticator Key{login.authenticatorKeySet ? " (blank keeps current)" : ""}</span>
        <input type="password" autoComplete="new-password" required={!login.authenticatorKeySet} maxLength={500} value={login.authenticatorKey ?? ""} onChange={(event) => onChange({ authenticatorKey: event.target.value })} className={inputClass} />
      </label>
      <div className="grid min-w-0 gap-1.5 text-xs text-[#9C9AAE]">
        <label className="grid gap-1.5">
          <span>CVV{login.cvvSet ? " (blank keeps current)" : ""}</span>
          <input type="password" autoComplete="off" inputMode="numeric" pattern="[0-9]{3,4}" maxLength={4} disabled={login.cvv === null} value={login.cvv ?? ""} onChange={(event) => onChange({ cvv: event.target.value })} className={inputClass} />
        </label>
        {login.cvvSet ? <label className="flex items-center gap-2"><input type="checkbox" checked={login.cvv === null} onChange={(event) => onChange({ cvv: event.target.checked ? null : "" })} />Remove saved CVV</label> : null}
      </div>
    </div>
  );
}
