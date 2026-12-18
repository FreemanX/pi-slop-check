function findMatches(text: string, rules: any[]): string[] {
  const out: string[] = [];
  for (const r of rules) {
    if (r.kind === "exact") out.push(text);
    else if (r.kind === "regex") out.push(text);
    else out.push(text);
  }
  return out;
}
class Searcher {
  run(q: string): string[] {
    return q ? [q] : [];
  }
}
