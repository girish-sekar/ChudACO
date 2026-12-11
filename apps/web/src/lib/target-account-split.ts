export type TargetAccountForSplit = {
  id: string;
  userId: string;
  accountNumber: number;
};

export function splitTargetAccountsByOwner<T extends TargetAccountForSplit>(accounts: T[]) {
  const grouped = new Map<string, T[]>();
  for (const account of accounts) {
    const ownerAccounts = grouped.get(account.userId) ?? [];
    ownerAccounts.push(account);
    grouped.set(account.userId, ownerAccounts);
  }

  const valor: T[] = [];
  const shikari: T[] = [];
  for (const ownerId of Array.from(grouped.keys()).sort()) {
    const ownerAccounts = grouped.get(ownerId)!;
    ownerAccounts.sort((first, second) =>
      first.accountNumber - second.accountNumber || first.id.localeCompare(second.id),
    );
    const valorCount = Math.floor(ownerAccounts.length / 2);
    const shikariCount = ownerAccounts.length - valorCount;
    valor.push(...ownerAccounts.slice(0, valorCount));
    shikari.push(...ownerAccounts.slice(valorCount, valorCount + shikariCount));
  }

  return { valor, shikari };
}

export function splitTargetProfilesByOwner<T extends TargetAccountForSplit>(accounts: T[]) {
  const grouped = new Map<string, T[]>();
  for (const account of accounts) {
    const ownerAccounts = grouped.get(account.userId) ?? [];
    ownerAccounts.push(account);
    grouped.set(account.userId, ownerAccounts);
  }

  const valor: T[] = [];
  const shikari: T[] = [];
  for (const ownerId of Array.from(grouped.keys()).sort()) {
    const ownerAccounts = grouped.get(ownerId)!;
    ownerAccounts.sort((first, second) =>
      first.accountNumber - second.accountNumber || first.id.localeCompare(second.id),
    );
    const shikariCount = Math.ceil(ownerAccounts.length / 2);
    shikari.push(...ownerAccounts.slice(0, shikariCount));
    valor.push(...ownerAccounts.slice(shikariCount));
  }

  return { valor, shikari };
}