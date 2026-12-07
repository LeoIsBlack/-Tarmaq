/**
 * Compute GS1 EAN-13 check digit for a 12-digit numeric string.
 */
export function computeEan13CheckDigit(twelveDigits) {
  const clean = String(twelveDigits).replace(/\D/g, '').slice(0, 12);
  if (clean.length !== 12) {
    throw new Error(`Expected 12 digits for EAN-13, got "${twelveDigits}"`);
  }
  let sum = 0;
  for (let i = 0; i < 12; i += 1) {
    const digit = Number(clean[i]);
    sum += i % 2 === 0 ? digit : digit * 3;
  }
  const mod = sum % 10;
  return String(mod === 0 ? 0 : 10 - mod);
}

/**
 * Build a valid 13-digit EAN-13 code from a 12-digit prefix.
 */
export function makeEan13(twelveDigits) {
  const clean = String(twelveDigits).replace(/\D/g, '').slice(0, 12).padEnd(12, '0');
  return clean + computeEan13CheckDigit(clean);
}

/**
 * Generate a unique Kazakhstan GS1 (487) EAN-13 barcode.
 */
export function generateKazakhEan13(existsFn) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const rand = String(Math.floor(100000000 + Math.random() * 900000000));
    const candidate = makeEan13(`487${rand}`);
    if (!existsFn || !existsFn(candidate)) {
      return candidate;
    }
  }
  const fallback = String(Date.now()).slice(-9).padStart(9, '0');
  return makeEan13(`487${fallback}`);
}

