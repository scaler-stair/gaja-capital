/**
 * Everything that makes this dashboard Gaja Capital's lives here and in the
 * color tokens at the top of app/globals.css.
 */
export const BRAND = {
  name: "Gaja Capital",
  legalName: "Gaja Alternative Asset Management Limited",
  /** Names a report for this company may use; a report naming another company gets a warning (lib/entity.ts). */
  entityNames: ["Gaja Alternative Asset Management Limited", "Gaja Capital"],
  product: "Board Intelligence",
  productLine: "Audit Committee and Board reports, findings and actions in one place.",
  /** Official artwork, if supplied: drop the file in public/brand/ and point this at it. */
  logoSrc: null as string | null,
} as const;
