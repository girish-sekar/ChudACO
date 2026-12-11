export type CheckoutStatus = "success" | "failed" | "pending";

export type Checkout = {
  id: string;
  userId: string;
  retailer: string;
  item: string;
  qtyLabel: string;
  price: string;
  status: CheckoutStatus;
  trackingNumber: string | null;
  orderNumber: string | null;
  ticketCode: string;
  occurredAt: string;
  imageUrl?: string | null;
};

export type BillingStatus = "due" | "paid" | "overdue";

export type BillingEntry = {
  id: string;
  userId: string;
  checkoutId: string | null;
  feeAmount: string;
  status: BillingStatus;
  paidMarkedAt: string | null;
  confirmedAt: string | null;
  createdAt: string;
  checkout: Checkout | null;
};

export type PricingRule = {
  id: string;
  category: string;
  priceRangeLabel: string;
  minPrice: string | null;
  maxPrice: string | null;
  feeType: "flat" | "percent";
  feeFlat: string | null;
  feePercent: string | null;
  sortOrder: number;
};

export type PaymentMethod = {
  id: string;
  key: string;
  label: string;
  handle: string;
  note: string;
};

export type Retailer = {
  id: string;
  name: string;
  isActive: boolean;
  sortOrder: number;
};

export const DEFAULT_RETAILERS = [
  "Target",
  "Pokemon Center",
  "Sam's Club",
  "Costco",
  "Bandai",
  "Valor",
  "Mattel",
  "Amazon",
  "Menards",
  "US Mint",
] as const;

export type RetailerLoginDraft = {
  id?: string;
  retailer: string;
  loginEmail: string;
  loginPassword: string;
  enabled: boolean;
  region?: string;
  accountType?: string;
  authenticatorKey?: string;
  cvv?: string | null;
  loginPasswordSet?: boolean;
  authenticatorKeySet?: boolean;
  cvvSet?: boolean;
};

export type AcoAccount = {
  id: string;
  userId: string;
  accountNumber: number;
  botProfileName: string;
  label: string;
  retailer: string;
  email: string | null;
  emailProvider: string | null;
  onlyOneCheckout: boolean;
  targetRaffleEnabled: boolean;
  loginEmail: string | null;
  shippingName: string | null;
  shippingPhone: string | null;
  shippingAddr: string | null;
  shippingCity: string | null;
  shippingState: string | null;
  shippingZip: string | null;
  billingSameAsShipping: boolean;
  billingName: string | null;
  billingPhone: string | null;
  billingAddr: string | null;
  billingCity: string | null;
  billingState: string | null;
  billingZip: string | null;
  status: "active" | "locked" | "banned";
  imapHost: string | null;
  imapPort: number;
  imapSecurity: string;
  imapConfigured: boolean;
  lastSyncAt: string | null;
  profileId?: string | null;
  imapConfigId?: string | null;
  cardId?: string | null;
  retailerLogins: {
    id: string;
    retailer: string;
    loginEmail: string;
    enabled: boolean;
    region?: string;
    accountType?: string;
    loginPasswordSet?: boolean;
    authenticatorKeySet?: boolean;
    cvvSet?: boolean;
  }[];
  retailerCards?: {
    id: string;
    retailer: string;
    cardId?: string | null;
    cardBrand: string | null;
    last4: string | null;
    expMonth: number | null;
    expYear: number | null;
    cardholderName: string | null;
    updatedAt: string;
  }[];
  retailerProfiles?: { retailer: string; profileId: string }[];
};

export type LinkedAccountRef = { id: string; accountNumber: number; label: string };

export type AcoProfileEntry = {
  id: string;
  name: string;
  shippingName: string | null;
  shippingPhone: string | null;
  shippingAddr: string | null;
  shippingCity: string | null;
  shippingState: string | null;
  shippingZip: string | null;
  billingSameAsShipping: boolean;
  billingName: string | null;
  billingPhone: string | null;
  billingAddr: string | null;
  billingCity: string | null;
  billingState: string | null;
  billingZip: string | null;
  accounts: LinkedAccountRef[];
  retailerProfiles: { retailer: string; acoAccount: LinkedAccountRef }[];
};

export type AcoImapConfigEntry = {
  id: string;
  email: string;
  emailProvider: string | null;
  imapHost: string;
  imapPort: number;
  imapSecurity: string;
  passwordSet: boolean;
  accounts: (LinkedAccountRef & { lastSyncAt: string | null })[];
};

export type AcoCardEntry = {
  id: string;
  label: string;
  cardholderName: string;
  cardBrand: string;
  last4: string;
  expMonth: number;
  expYear: number;
  accounts: LinkedAccountRef[];
  retailerCards: { retailer: string; acoAccount: LinkedAccountRef }[];
};

export type CardOnFile = {
  id: string;
  acoAccountId: string;
  cardBrand: string | null;
  last4: string | null;
  expMonth: number | null;
  expYear: number | null;
  cardholderName: string | null;
  updatedAt: string;
};

export type RetailerCard = {
  id: string;
  acoAccountId: string;
  retailer: string;
  cardBrand: string | null;
  last4: string | null;
  expMonth: number | null;
  expYear: number | null;
  cardholderName: string | null;
  updatedAt: string;
};

export type AdminCheckoutRow = {
  id: string;
  userId: string;
  acoAccountId: string | null;
  retailer: string;
  item: string;
  qtyLabel: string;
  price: string;
  status: CheckoutStatus;
  trackingNumber: string | null;
  orderNumber: string | null;
  ticketCode: string;
  occurredAt: string;
  user: {
    id: string;
    username: string;
    discordId: string;
  };
  acoAccount: {
    id: string;
    label: string;
  } | null;
};

export type AdminCheckoutSummary = {
  totalCheckouts: number;
  successCount: number;
  failedCount: number;
  pendingCount: number;
  totalDollarVolume: string;
};

export type AdminBillingPendingEntry = {
  id: string;
  userId: string;
  checkoutId: string | null;
  feeAmount: string;
  status: BillingStatus;
  paidMarkedAt: string | null;
  confirmedAt: string | null;
  createdAt: string;
  user: {
    id: string;
    username: string;
    discordId: string;
  };
  checkout: {
    id: string;
    item: string;
    retailer: string;
  } | null;
};

export type Profile = {
  id: string;
  discordId: string;
  username: string;
  avatarUrl: string | null;
  notifyOnSuccess: boolean;
  notifyOnFailure: boolean;
  notifyWeeklySummary: boolean;
  accountManagementMode: "classic" | "modular";
  createdAt: string;
};

export type DropSummaryTotals = {
  successfulCheckouts: number;
  totalDollarVolume: string;
  averageOrderValue: string;
  uniqueBuyers: number;
  uniqueRetailers: number;
};

export type DropSummaryRetailerRow = {
  retailer: string;
  count: number;
  volume: string;
};

export type DropSummaryItemRow = {
  item: string;
  imageUrl: string | null;
  count: number;
  pricedCount: number;
  volume: string;
};

export type DropSummaryDayRow = {
  date: string;
  count: number;
  volume: string;
};

export type DropSummaryBuyerRow = {
  userId: string;
  username: string;
  count: number;
  volume: string;
};

export type DropSummaryGapRow = {
  messageId: string;
  occurredAt: string;
  profile: string;
  item: string;
  imageUrl: string | null;
  quantity: string;
  price: string;
  retailer: string | null;
  userId: string | null;
  username: string;
  resolved: boolean;
};

export type DropSummaryReconciliation =
  | { configured: false }
  | {
      configured: true;
      error: string | null;
      likelyMissingMessageContentIntent: boolean;
      discordMessagesScanned: number;
      successMessagesFound: number;
      matchedInDatabase: number;
      databaseOnlyCount: number;
      gapCount: number;
      gapVolume: string;
      unpricedGapCount: number;
      resolvedGapCount: number;
      unresolvedGapCount: number;
      gaps: DropSummaryGapRow[];
    };

export type DropSummaryResponse = {
  range: { from: string; to: string };
  sourceOfTruth: "discord" | "database";
  totals: DropSummaryTotals;
  byRetailer: DropSummaryRetailerRow[];
  byItem: DropSummaryItemRow[];
  byDay: DropSummaryDayRow[];
  topBuyers: DropSummaryBuyerRow[];
  recent: AdminCheckoutRow[];
  reconciliation: DropSummaryReconciliation;
};

export async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { credentials: "include" });
  if (!response.ok) {
    const payload = await response.text();
    throw new Error(payload || `Request failed: ${response.status}`);
  }

  return (await response.json()) as T;
}

export function toCurrency(value: string | number): string {
  const amount = typeof value === "number" ? value : Number(value);
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2,
  }).format(amount || 0);
}

export function formatDate(value: string | Date): string {
  const date = typeof value === "string" ? new Date(value) : value;
  return date.toLocaleString();
}

export function statusLabel(status: CheckoutStatus): string {
  if (status === "pending") {
    return "In queue";
  }

  return status.charAt(0).toUpperCase() + status.slice(1);
}