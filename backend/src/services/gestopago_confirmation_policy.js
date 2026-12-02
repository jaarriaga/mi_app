// Application safety policy, not a claim about a provider rate limit.
// First reconciliation >=62 seconds; max five attempts, including interrupted claims.
export const confirmationDelaysMs = Object.freeze([62000, 5 * 60000, 15 * 60000, 60 * 60000, 4 * 60 * 60000]);
export const maxConfirmationAttempts = confirmationDelaysMs.length;
export function nextConfirmationAt({ sentAt, now, tries = 0 }) {
  if (!Number.isSafeInteger(tries) || tries < 0 || tries >= maxConfirmationAttempts || !Number.isFinite(sentAt)) return null;
  const at = Math.max(now + confirmationDelaysMs[tries], sentAt + 62000);
  return at < sentAt + 86400000 ? at : null;
}
