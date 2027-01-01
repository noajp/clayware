// Named actions a builder declares beside its app: the records the Agent may
// add, change, remove and list, with their fields. No code runs on the
// server — a small declarative vocabulary, executed here against the same
// top-level keys the screen saves, so a conversation stops touching raw
// JSON and a wrong field is refused instead of landing in the data.

export interface AppActionField {
  name: string;
  type: "string" | "number" | "boolean";
  required?: boolean;
  /** The values a status can take. */
  values?: string[];
  /** Filled with today's date (yyyy-mm-dd) when not given. */
  today?: boolean;
}

export interface AppAction {
  name: string;
  description: string;
  kind: "add" | "update" | "remove" | "list";
  keyPrefix: string;
  fields?: AppActionField[];
}

const NAME = /^[a-z][A-Za-z0-9]{1,60}$/;
const FIELD = /^[A-Za-z][A-Za-z0-9_]{0,60}$/;
const PREFIX = /^[A-Za-z][A-Za-z0-9_-]{0,40}:$/;

/** Pure. The builder's declared actions, or why they are not actions. */
export function parseAppActions(value: unknown): AppAction[] {
  if (!Array.isArray(value)) throw new Error("actions is not an array");
  if (value.length > 30) throw new Error("too many actions");
  const names = new Set<string>();
  return value.map((raw) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("an action is not an object");
    const a = raw as Record<string, unknown>;
    if (typeof a.name !== "string" || !NAME.test(a.name) || names.has(a.name)) {
      throw new Error(`an action name is missing, repeated or not camelCase: ${String(a.name)}`);
    }
    names.add(a.name);
    if (typeof a.description !== "string" || !a.description.trim() || a.description.length > 300) {
      throw new Error(`action ${a.name} has no short description`);
    }
    if (!["add", "update", "remove", "list"].includes(String(a.kind))) {
      throw new Error(`action ${a.name} kind must be add, update, remove or list`);
    }
    if (typeof a.keyPrefix !== "string" || !PREFIX.test(a.keyPrefix)) {
      throw new Error(`action ${a.name} keyPrefix must look like "company:"`);
    }
    const fields = a.fields === undefined ? [] : a.fields;
    if (!Array.isArray(fields) || fields.length > 30) throw new Error(`action ${a.name} fields is not a short array`);
    if ((a.kind === "add" || a.kind === "update") && !fields.length) {
      throw new Error(`action ${a.name} needs its fields`);
    }
    const parsed = fields.map((fRaw) => {
      if (!fRaw || typeof fRaw !== "object" || Array.isArray(fRaw)) throw new Error(`a field of ${a.name} is not an object`);
      const f = fRaw as Record<string, unknown>;
      if (typeof f.name !== "string" || !FIELD.test(f.name)) throw new Error(`a field of ${a.name} has no name`);
      if (!["string", "number", "boolean"].includes(String(f.type))) {
        throw new Error(`field ${f.name} type must be string, number or boolean`);
      }
      const values = f.values === undefined ? undefined : f.values;
      if (values !== undefined && (!Array.isArray(values) || values.length > 30
        || values.some((v) => typeof v !== "string" || !v || v.length > 80))) {
        throw new Error(`field ${f.name} values must be short strings`);
      }
      return {
        name: f.name, type: f.type as AppActionField["type"],
        ...(f.required === true ? { required: true } : {}),
        ...(values ? { values: values as string[] } : {}),
        ...(f.today === true ? { today: true } : {}),
      };
    });
    return {
      name: a.name, description: a.description, kind: a.kind as AppAction["kind"],
      keyPrefix: a.keyPrefix, ...(parsed.length ? { fields: parsed } : {}),
    };
  });
}

function checked(action: AppAction, input: Record<string, unknown>, partial: boolean) {
  const fields = action.fields ?? [];
  const known = new Set(fields.map((f) => f.name));
  for (const key of Object.keys(input)) {
    if (key !== "id" && !known.has(key)) throw new Error(`${action.name} に ${key} という項目はありません`);
  }
  const record: Record<string, unknown> = {};
  for (const f of fields) {
    let v = input[f.name];
    if (v === undefined && f.today && !partial) v = new Date().toISOString().slice(0, 10);
    if (v === undefined) {
      if (f.required && !partial) throw new Error(`${action.name} には ${f.name} が要ります`);
      continue;
    }
    if (typeof v !== f.type || (f.type === "number" && !Number.isFinite(v as number))) {
      throw new Error(`${f.name} は ${f.type} で渡してください`);
    }
    if (f.values && !f.values.includes(String(v))) {
      throw new Error(`${f.name} は ${f.values.join(" / ")} のどれかです`);
    }
    record[f.name] = v;
  }
  return record;
}

/** Pure. One declared action against the state as read: what to merge, or
 *  the records a list answers with. Permission and History stay with the
 *  merge the caller writes through. */
export function planAppAction(
  action: AppAction,
  state: Record<string, unknown>,
  input: Record<string, unknown>,
): { set?: Record<string, unknown>; unset?: string[]; result: unknown } {
  if (action.kind === "list") {
    const records = Object.entries(state)
      .filter(([k]) => k.startsWith(action.keyPrefix))
      .map(([k, v]) => ({ id: k.slice(action.keyPrefix.length), ...(v as Record<string, unknown>) }));
    return { result: records };
  }
  if (action.kind === "add") {
    const record = checked(action, input, false);
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    return { set: { [`${action.keyPrefix}${id}`]: record }, result: { id, ...record } };
  }
  const id = typeof input.id === "string" ? input.id.trim() : "";
  if (!id || id.includes(":")) throw new Error(`${action.name} には記録の id が要ります`);
  const key = `${action.keyPrefix}${id}`;
  const existing = state[key];
  if (!existing || typeof existing !== "object") throw new Error("その記録はありません。list のアクションで確かめてください");
  if (action.kind === "remove") return { unset: [key], result: { id, removed: true } };
  const record = { ...(existing as Record<string, unknown>), ...checked(action, input, true) };
  return { set: { [key]: record }, result: { id, ...record } };
}
