/**
 * CSV normalization, formula-injection sanitization, and CSV export helpers.
 */

export function sanitizeCell(value) {
  const cleaned = String(value ?? "").trim();
  if (/^[=+\-@]/.test(cleaned)) {
    return `'${cleaned}`;
  }
  return cleaned;
}

export function normalizeRegNumber(value) {
  return String(value ?? "")
    .trim()
    .replace(/\s+/g, "")
    .toUpperCase();
}

export function normalizeEmail(value) {
  return String(value ?? "").trim().toLowerCase();
}

export function toCsvString(headers, rows) {
  const escape = (val) => {
    const s = sanitizeCell(val);
    if (/[",\n\r]/.test(s)) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  const lines = [headers.map(escape).join(",")];
  for (const row of rows) {
    lines.push(row.map(escape).join(","));
  }
  return lines.join("\r\n");
}
