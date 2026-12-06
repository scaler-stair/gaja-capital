/**
 * Does the company a report says it covers match the company this dashboard is for? Used to warn
 * when a report for another company is uploaded by mistake. No "server-only" import, for the tests.
 */

/** Legal suffixes and joining words that vary between ways of writing one company's name. */
const NOISE = new Set(["limited", "ltd", "private", "pvt", "llp", "inc", "plc", "the", "co", "and", "of"]);

/** Words too common in company names to identify one on their own. */
const GENERIC = new Set([
  "capital", "asset", "assets", "management", "alternative", "alternatives", "fund", "funds", "group",
  "holdings", "india", "investment", "investments", "advisors", "advisers", "partners", "services", "company",
]);

export function normalizeEntity(name: string): string {
  return name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((word) => word && !NOISE.has(word))
    .join(" ");
}

/**
 * True when the reported name matches one of the expected names: one contains the other as whole
 * words, after legal suffixes and punctuation are removed, and the shorter one has a distinctive
 * word (so "Gaja" matches, "Capital" alone does not). Null when the report names no company.
 */
export function entityMatches(reported: string | null | undefined, expected: readonly string[]): boolean | null {
  const name = normalizeEntity(reported ?? "");
  if (!name) return null;
  return expected.some((candidate) => {
    const other = normalizeEntity(candidate);
    if (!other) return false;
    const [shorter, longer] = name.length <= other.length ? [name, other] : [other, name];
    const distinctive = shorter.split(" ").some((word) => !GENERIC.has(word));
    return distinctive && ` ${longer} `.includes(` ${shorter} `);
  });
}
