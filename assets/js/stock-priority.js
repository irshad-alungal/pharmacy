// Stable ordering for medicine search suggestions: eligible stock first;
// zero, missing, negative, expired or otherwise ineligible stock at the end.
export function prioritizeInStock(items) {
  return [...(Array.isArray(items) ? items : [])].sort((a, b) =>
    Number(!(Number(a?.available_stock) > 0)) - Number(!(Number(b?.available_stock) > 0))
  );
}
