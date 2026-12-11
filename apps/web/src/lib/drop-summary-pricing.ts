import { ascendedHeroesTechStickerUnitPrice, knownItemUnitPrice } from "./known-item-pricing";

export type DropSummaryPricingRule = {
  category: string;
  priceRangeLabel: string;
};

function is30thCelebrationBoosterBundle(item: string): boolean {
  return /\b30th\b.*\bcelebration\b.*\bbooster\s+bundles?\b/i.test(item);
}

function normalizeTerms(value: string): string[] {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/ultra[-\s]+premium\s+collection/g, " upc ")
    .replace(/elite\s+trainer\s+box(?:es)?/g, " etb ")
    .replace(/\betbs?\b/g, " etb ")
    .replace(/booster\s+bundles?/g, " booster bundle ")
    .replace(/booster\s+box(?:es)?/g, " booster box ")
    .replace(/[^a-z0-9/]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((term) => (term.length > 3 && term.endsWith("s") ? term.slice(0, -1) : term));
}

function knownDropSummaryUnitPrice(item: string, retailer: string): number | null {
  const terms = new Set(normalizeTerms(item));
  if (retailer.toLowerCase().includes("target") &&
      ["30th", "celebration", "upc", "night"].every((term) => terms.has(term))) {
    return knownItemUnitPrice("1012850570");
  }
  return knownItemUnitPrice(item);
}

function matchesCategory(category: string, item: string, retailer: string): boolean {
  const categoryText = category
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  const retailerText = retailer.toLowerCase();
  const isPokemonCenter = retailerText.includes("pokemon center") || retailerText.includes("pkc");

  if (categoryText.includes("target") && !retailerText.includes("target")) {
    return false;
  }
  if (categoryText.includes("pkc") && !isPokemonCenter) {
    return false;
  }
  if (categoryText.includes("regular") && isPokemonCenter) {
    return false;
  }

  const alternatives: string[][] = [];
  const matchableCategory = categoryText
    .replace(/\b([a-z0-9]+)\s*\/\s*([a-z0-9]+)\b/g, (_, first: string, second: string) => {
      alternatives.push([first, second]);
      return " ";
    })
    .replace(/\b([a-z0-9]+)\s+or\s+([a-z0-9]+)\b/g, (_, first: string, second: string) => {
      alternatives.push([first, second]);
      return " ";
    });
  const ignoredTerms = new Set(["1x", "target", "pkc", "regular", "styles", "may", "vary"]);
  const requiredTerms = normalizeTerms(matchableCategory).filter((term) => !ignoredTerms.has(term));
  const itemTerms = new Set(normalizeTerms(item));

  return (
    requiredTerms.every((term) => itemTerms.has(term)) &&
    alternatives.every((group) => group.some((term) => itemTerms.has(normalizeTerms(term)[0])))
  );
}

export function resolveDropSummaryPrice(
  item: string,
  retailer: string,
  rules: DropSummaryPricingRule[],
): number | null {
  const knownUnitPrice = knownDropSummaryUnitPrice(item, retailer);
  if (knownUnitPrice !== null) {
    return knownUnitPrice;
  }
  if (is30thCelebrationBoosterBundle(item)) {
    return 31.99;
  }
  const stickerUnitPrice = ascendedHeroesTechStickerUnitPrice(item);
  if (stickerUnitPrice !== null) {
    return stickerUnitPrice;
  }

  const matchingPrices = rules
    .filter((rule) => matchesCategory(rule.category, item, retailer))
    .map((rule) => {
      const exactPrice = rule.priceRangeLabel.trim().match(/^\$\s*(\d+(?:\.\d{1,2})?)$/);
      return exactPrice ? Number(exactPrice[1]) : null;
    })
    .filter((price): price is number => price !== null && Number.isFinite(price));

  if (matchingPrices.length === 0 || matchingPrices.some((price) => price !== matchingPrices[0])) {
    return null;
  }

  return matchingPrices[0];
}

export function resolveDropSummaryOrderPrice(
  item: string,
  retailer: string,
  quantity: number,
  rules: DropSummaryPricingRule[],
  reportedPrice?: number | null,
): number | null {
  const knownUnitPrice = knownDropSummaryUnitPrice(item, retailer);
  if (knownUnitPrice !== null) {
    return knownUnitPrice * quantity;
  }
  if (is30thCelebrationBoosterBundle(item)) {
    return 31.99 * quantity;
  }
  const stickerUnitPrice = ascendedHeroesTechStickerUnitPrice(item);
  if (stickerUnitPrice !== null) {
    return stickerUnitPrice * quantity;
  }

  const isPorsche930 = /hot wheels\s+rlc\s+exclusive\s+rwb\s+porsche\s+930/i.test(item);
  if (reportedPrice != null && reportedPrice > 0) {
    return isPorsche930 && reportedPrice === 38 ? reportedPrice * quantity : reportedPrice;
  }
  const unitPrice = resolveDropSummaryPrice(item, retailer, rules) ?? (isPorsche930 ? 38 : null);
  return unitPrice === null ? null : unitPrice * quantity;
}