// Stand-in for typebox's Type (offline test mode): JSON-schema-shaped objects, enough
// for the suites to read the tool's parameters and descriptions.
const opts = (args) => args.find((a) => a && typeof a === "object" && !Array.isArray(a)) || {};
const special = {
  Object: (properties, o = {}) => ({ type: "object", properties, ...o }),
  Array: (items, o = {}) => ({ type: "array", items, ...o }),
  Optional: (schema) => ({ ...schema, optional: true }),
  Union: (anyOf, o = {}) => ({ anyOf, ...o }),
  Literal: (value, o = {}) => ({ const: value, ...o }),
};
export const Type = new Proxy({}, { get: (_, k) => special[k] || ((...a) => ({ type: String(k).toLowerCase(), ...opts(a) })) });
