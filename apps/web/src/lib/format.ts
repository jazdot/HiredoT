/** Strip trailing 5+ digit fixture/test suffixes from display names cleanly. */
export function cleanDisplayName(value: string | null | undefined): string {
  if (!value) return "";
  return value.replace(/\s+\d{5,}$/, "").trim();
}
