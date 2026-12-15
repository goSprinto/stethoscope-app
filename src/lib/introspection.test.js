import { isIntrospectionQuery } from "./introspection";

describe("isIntrospectionQuery", () => {
  it.each([
    "{ __schema { types { name } } }",
    '{ __type(name: "Query") { fields { name } } }',
    "query { __type (name:\"X\") { name } }",
  ])("flags %s", (q) => expect(isIntrospectionQuery(q)).toBe(true));

  it.each([
    "{ device { __typename id } }",
    "{ device { id } }",
    "",
    undefined,
  ])("lets %s through", (q) => expect(isIntrospectionQuery(q)).toBe(false));
});
