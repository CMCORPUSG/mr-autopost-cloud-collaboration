// Only the explicitly selected (or unique) official destination per social network.
// Keep alternate authorizations in the management view; never guess an ambiguous destination.
export function selectedBrandAccounts(brand) {
  const accounts = brand?.accounts ?? [];
  return ['facebook','instagram','youtube','tiktok'].flatMap(platform => {
    const members = accounts.filter(a => a.platform === platform);
    const id = brand?.selectedAccounts?.[platform];
    if (members.length === 1) return members;
    const selected = members.filter(a => id != null && String(a.remoteId) === String(id));
    return selected.length === 1 ? selected : [];
  });
}
