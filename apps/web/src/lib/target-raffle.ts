export const targetRaffleAccountWhere = {
  targetRaffleEnabled: true,
  OR: [
    { retailerLogins: { some: { retailer: { equals: "Target", mode: "insensitive" as const }, enabled: true } } },
    { retailerLogins: { none: {} }, retailer: { equals: "Target", mode: "insensitive" as const } },
  ],
};
