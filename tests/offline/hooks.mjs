// Module resolve hook for the offline test mode (see register.mjs).
// STUBS is the single source of the mapping, shared with register.mjs.
export const STUBS = {
  typebox: "stub-typebox.mjs",
  "@earendil-works/pi-tui": "stub-tui.mjs",
  "@earendil-works/pi-coding-agent": "stub-agent.mjs",
};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(STUBS, specifier)) return { url: new URL(STUBS[specifier], import.meta.url).href, shortCircuit: true };
  return next(specifier, context);
}
