function renderList(items, opts) {
  const out = [];
  for (const it of items) {
    if (!it) continue;
    out.push(opts.prefix + it.name);
  }
  return out;
}
const fmt = (x) => x == null ? "n/a" : String(x);
module.exports = { renderList, fmt };
