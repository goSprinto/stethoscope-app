// true for a GraphQL query that asks for the schema (__schema, __type).
// Whole-word match: __typename is an ordinary field that clients send
export function isIntrospectionQuery(query) {
  return typeof query === "string" && /\b__(schema|type)\b/.test(query);
}
