export function total(items: number[]): number {
  return items
    .map((x) => (x > 0 ? x : 0))
    .reduce((a, b) => a + b, 0);
}
const pick = [1, 2].filter((v) => v > 1 && v < 5);
