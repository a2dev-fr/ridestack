// Does a name say "production"? Pure, so it can be tried on its own.

const PRODUCTION_WORD = /(^|[^a-z0-9])(prod|prd|production)(?=[^a-z]|$)/i;
const PRODUCTION_END = /(prod|prd)$/i;

/**
 * "prod", "prd" or "production" as a word ("acme-prd-weu", "orders-prod01",
 * "OrdersProd", "ProdEU"), or at the end of a name ("acmeprod"). "products"
 * or "reproduce" don't count.
 */
export function namesProduction(text: string): boolean {
  const words = text.replace(/([a-z0-9])([A-Z])/g, '$1 $2');
  return PRODUCTION_WORD.test(words) || PRODUCTION_END.test(text.trim());
}

/** The namespace's own name in an endpoint ("acme-prd" in "acme-prd.servicebus.windows.net"). */
export function namespaceName(endpoint: string | undefined): string {
  return endpoint?.split('.')[0] ?? '';
}
