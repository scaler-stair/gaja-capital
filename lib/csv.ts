/**
 * One CSV cell, safe to open in Excel, LibreOffice or Google Sheets.
 *
 * Every cell is quoted. A cell that a spreadsheet could read as a formula (one starting with
 * =, +, -, @, a tab, a line break, their full-width forms, or any of these after leading spaces)
 * gets a leading apostrophe, so it is shown as text and never run (OWASP CSV injection guidance).
 */
const FORMULA_START = /^(?:[\t\r\n]|\s*[=+\-@＝＋－＠])/;

export function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  const safe = FORMULA_START.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}
