/** QR с чека или номер накладной, а не штрихкод товара */
export const looksLikeOrderCode = (code: string) =>
  code.includes(':') || code.includes('/pass/') || /^(tm|qo)-\d+$/i.test(code);
