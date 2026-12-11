const knownTargetProducts = [
  {
    id: "1012793604",
    name: "Pokémon Trading Card Game: Mega Evolution— Delta Reign Elite Trainer Box",
    unitPrice: 59.99,
  },
  {
    id: "1012850570",
    name: "Pokémon Trading Card Game: 30th Celebration Ultra-Premium Collection- Day",
    unitPrice: 249.99,
  },
  {
    id: "1012663804",
    name: "Pokémon Trading Card Game: 30th Celebration Ditto Premium Collection",
    unitPrice: 49.99,
  },
  {
    id: "1013645543",
    name: "Pokémon Trading Card Game: Unova Heavy Hitters Premium Collection",
    unitPrice: 79.99,
  },
] as const;

export function normalizeKnownItemName(item: string): string {
  const knownTargetProduct = knownTargetProducts.find((product) => item.includes(product.id));
  if (knownTargetProduct) return knownTargetProduct.name;
  if (/\bone\s+piece\b.*\bmini[\s-]+case\s+set\b/i.test(item)) {
    return "One Piece Card Game Mini Case Set";
  }
  if (/\bone\s+piece\b/i.test(item) && /\btins?\b/i.test(item)) return "One Piece Tin";
  return item;
}

export function normalizeDropSummaryItemName(item: string): string {
  return normalizeKnownItemName(item)
    .replace(/^\[([\s\S]+)\]\(https?:\/\/[^)]+\)$/i, "$1")
    .replace(/^\(\d+(?:-\d+)*\)\s*/, "")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)))
    .replace(/&#x([\da-f]+);/gi, (_, code: string) => String.fromCharCode(parseInt(code, 16)))
    .replace(/&amp;/gi, "&")
    .replace(/\s+-\s+\$[0-9][0-9,]*(?:\.[0-9]{2})?\s*$/, "")
    .trim();
}

export function knownTargetProductUnitPrice(item: string): number | null {
  return knownTargetProducts.find((product) => item.includes(product.id) || item === product.name)?.unitPrice ?? null;
}

export function knownItemUnitPrice(item: string): number | null {
  const targetPrice = knownTargetProductUnitPrice(item);
  if (targetPrice !== null) return targetPrice;
  if (/\bone\s+piece\b.*\bmini[\s-]+case\s+set\b/i.test(item)) return 12.99;
  if (/\bone\s+piece\b/i.test(item) && /\btins?\b/i.test(item)) return 12.99;
  if (/\bmega\s+gardevoir\b/i.test(item)) return 54.99;
  if (/\bone\s+piece\b.*\bheroines\b.*\bgift collection\b/i.test(item)) return 45.99;
  if (/\blava\s+lamp\b.*\bneedoh\b/i.test(item)) return 30;
  return null;
}

export function ascendedHeroesTechStickerUnitPrice(item: string): number | null {
  return /\bascended\s+heroes\b.*\btech\s+sticker\s+collection\b/i.test(item) ? 19.99 : null;
}