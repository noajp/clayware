// One JSON file per workspace. Enough for an MVP run by one team; the shape
// (sources → items → cards → courses/lessons, plus progress) is what a
// database would hold later.

import fs from "node:fs";
import path from "node:path";
import type { Store, Team } from "./types";

const DIR = process.env.TSUGITE_DATA_DIR ?? path.join(process.cwd(), ".data");
const FILE = path.join(DIR, "store.json");

export const DEFAULT_TEAM: Team = {
  company: "未設定の会社",
  name: "未設定のチーム",
  newcomer: "新人",
  manager: "管理者",
  goal: "",
};

export function emptyStore(team: Team = DEFAULT_TEAM): Store {
  return {
    team,
    sources: [],
    items: [],
    cards: [],
    courses: [],
    lessons: [],
    progress: [],
    extractor: "rule",
    log: [],
  };
}

export function readStore(): Store {
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, "utf8")) as Partial<Store>;
    return { ...emptyStore(), ...raw } as Store;
  } catch {
    return emptyStore();
  }
}

export function writeStore(store: Store): void {
  fs.mkdirSync(DIR, { recursive: true });
  const tmp = `${FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 1));
  fs.renameSync(tmp, FILE);
}

/** Read, change, write. Every write in the app goes through here. */
export function updateStore(fn: (s: Store) => void): Store {
  const s = readStore();
  fn(s);
  writeStore(s);
  return s;
}

export function log(store: Store, message: string): void {
  store.log.push({ at: new Date().toISOString(), message });
  if (store.log.length > 200) store.log.splice(0, store.log.length - 200);
}
