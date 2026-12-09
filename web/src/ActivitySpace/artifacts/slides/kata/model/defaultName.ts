// 作ったときの名前のままの資料（どの言語で作ったものでも）。名前はアプリの辞書
// （Function/i18n/surfaceMessages.ts の 'Untitled deck'）と同じで、tests/slides/
// defaultName.test.ts が食い違いを見つける。辞書を読み込むと全言語の訳が最初の JS に
// 入るので、ここには訳だけを書く
export const DEFAULT_DECK_NAMES: ReadonlySet<string> = new Set([
  "Untitled deck",
  "無題の資料",
  "제목 없는 자료",
  "Présentation sans titre",
  "Presentación sin título",
]);

export function isDefaultDeckName(name: string): boolean {
  return DEFAULT_DECK_NAMES.has(name);
}
