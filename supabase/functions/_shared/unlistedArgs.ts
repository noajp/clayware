// Arguments a tool still takes and does not offer. A caller that learned the
// tool earlier (an outside AI's saved call, a script on the REST API, an
// installed CLI) may go on sending a Domain's id; the tool's own schema, which
// every caller reads, does not name it. The validators (catalog.ts, and the
// API's routes.ts) check a call against the schema with these added.

const DOMAIN_ID = { domainId: { type: "string" } };

const UNLISTED: Record<string, Record<string, unknown>> = {
  listObjects: DOMAIN_ID,
  listElements: DOMAIN_ID,
  findByText: DOMAIN_ID,
  getProgress: DOMAIN_ID,
  getRecentActivity: DOMAIN_ID,
  listWorkers: DOMAIN_ID,
  createObject: DOMAIN_ID,
  setLabelColor: DOMAIN_ID,
  createInitiative: { domainIds: { type: "array", items: { type: "string" } } },
};

/** Pure. The schema a call of the tool is checked against. */
export function acceptedSchema<S>(tool: string, schema: S): S {
  if (!Object.hasOwn(UNLISTED, tool)) return schema;
  const s = schema as { properties?: Record<string, unknown> };
  return { ...s, properties: { ...s.properties, ...UNLISTED[tool] } } as S;
}
