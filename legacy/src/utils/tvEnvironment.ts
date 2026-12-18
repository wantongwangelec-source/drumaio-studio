/** Only the native TV host may enable TV behavior; viewport size is irrelevant. */
export function isAndroidTV(
  userAgent = typeof navigator === "undefined" ? "" : navigator.userAgent,
): boolean {
  return /Android/i.test(userAgent) && /\bDrumaioTV\/1\b/.test(userAgent);
}
