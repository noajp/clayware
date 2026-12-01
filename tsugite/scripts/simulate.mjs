// Runs the fictional team end to end through the real screens:
//   manager loads the team's raw material → Clay extracts and builds courses
//   → the veteran clears the review queue in a few minutes → the manager
//   renames courses, adds instructions and material, asks Clay for a lesson,
//   adds one piece of knowledge, distributes → the newcomer watches, answers,
//   asks Clay, and checks before a task.
// node scripts/simulate.mjs <shotDir>   (server on BASE, default :3100)
import fs from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const out = process.argv[2] ?? "shots/sim";
fs.mkdirSync(out, { recursive: true });
const base = process.env.BASE ?? "http://localhost:3100";
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
let n = 0;
const shot = async (name, full = false) => {
  n += 1;
  const f = `${out}/${String(n).padStart(2, "0")}-${name}.png`;
  await page.screenshot({ path: f, fullPage: full });
  console.log("shot", f);
};
const go = (p) => page.goto(base + p, { waitUntil: "networkidle" });
const say = (who, what) => console.log(`【${who}】${what}`);
const settle = async () => {
  // Server actions refresh the page after they return; give that a moment.
  await page.waitForTimeout(500);
  await page.waitForLoadState("networkidle");
};

// ---- 1. Manager loads the team's material
say("鈴木（管理者）", "Studio を開き、架空のチームの素材を取り込む");
await go("/studio");
await page.getByRole("button", { name: "架空のチームで試す" }).click();
await page.waitForURL("**/studio");
await settle();
await shot("studio-after-import", true);

// ---- 2. Veteran: clears the review queue, five at a time
say("田中（ベテラン）", "確認待ちを5件ずつ見る");
await go("/studio/review");
await shot("review-first-batch", true);
let clicks = 0;
for (let round = 0; round < 15; round++) {
  const newer = page.getByRole("button", { name: "新しいほう" }).first();
  const ok = page.getByRole("button", { name: "合っている" }).first();
  if (await newer.count()) await newer.click();
  else if (await ok.count()) await ok.click();
  else break;
  clicks += 1;
  await settle();
  await page.waitForTimeout(150);
}
say("田中（ベテラン）", `${clicks}件を確認した`);
await go("/studio/review");
await shot("review-done");

// ---- 3. Manager shapes the courses
say("鈴木（管理者）", "コースの名前を、新人に分かる言葉に直す");
// Courses are found by a lesson they hold, so a different grouping still lands.
const renames = [
  ["月末締めってどの順番", "月末締め", "出荷確定から請求書まで。順番を間違えると請求が漏れます。"],
  ["当日出荷の締め", "締め時間と年末", "当日出荷の締め時間と、年末の繁忙期の決まり。"],
  ["欠品した商品", "特値と欠品（営業が決めること）", "単価と代わりの商品は営業が決める。受注課が決めないこと。"],
  ["特値の", "特値（特別単価）", "単価は営業が決める。期限切れに気づくのは受注課。"],
  ["丸久ストアさんの受注", "納品期限と納品先", "賞味期限の残りと、店舗ごとの納品先コード。"],
  ["ヤマセ商事", "取引先ごとの単位", "ケース単位と個数単位の取り違えを防ぐ。"],
  ["冷凍品", "伝票の書き方", "備考欄と納品先コード。上長チェックでよく差し戻されるところ。"],
  ["受注マニュアル（2019年版）", "古いマニュアルの扱い", "2019年のマニュアルは古い。正しいやり方の探し方。"],
];
const renamed = new Set();
for (const [lessonText, to, desc] of renames) {
  await go("/studio");
  const sec = page.locator("section", { has: page.locator("a", { hasText: lessonText }) }).filter({ has: page.locator("details") }).first();
  if (!(await sec.count())) {
    console.log("  (コースが見つからない)", lessonText);
    continue;
  }
  const from = await sec.locator("h2").first().textContent();
  if (from === "全体像" || renamed.has(from)) continue;
  renamed.add(to);
  await sec.locator("summary").first().click();
  await sec.getByLabel("コースの名前").fill(to);
  await sec.getByLabel("コースの説明").fill(desc);
  await sec.getByRole("button", { name: "保存" }).click();
  await settle();
  console.log("  ", from, "→", to);
}

say("鈴木（管理者）", "目標の「月末締め」コースを、全体像のすぐ後ろへ動かす");
for (let k = 0; k < 10; k++) {
  await go("/studio");
  const titles = await page.locator("section h2").allTextContents();
  const at = titles.indexOf("月末締め");
  if (at <= 1) break;
  await page.locator("section", { has: page.locator("h2", { hasText: /^月末締め$/ }) }).getByRole("button", { name: "コースを上へ" }).click();
  await settle();
}

say("鈴木（管理者）", "全体像の教材に、新人への指示を足す");
await go("/studio");
await page.getByRole("link", { name: "この課の仕事の全体像", exact: true }).first().click();
await settle();
await page.getByPlaceholder("例：配属3日目までに見てください。").fill("配属初日に「全体像」の4本を見てください。分からない言葉は Clay に聞いてかまいません。実際の受注入力は2日目から伊藤さんの隣で始めます。");
await page.getByRole("button", { name: "指示を足す" }).click();
await settle();
await shot("lesson-editor", true);

say("鈴木（管理者）", "締め時間の教材に、年末年始の納品スケジュール表を添付する");
await go("/studio");
const yearEnd = page.locator("section", { has: page.locator("h2", { hasText: "締め時間と年末" }) }).first();
if (await yearEnd.count()) {
  await yearEnd.locator("a[href^='/studio/lesson/']").nth(1).click();
  await page.waitForURL("**/studio/lesson/**");
  await settle();
  await page.getByPlaceholder("資料の名前（省略可）").fill("2026年 年末年始の納品スケジュール表");
  // Passed as contents: setInputFiles drops files whose path is not ASCII.
  const schedule = "samples/manager/年末年始_納品スケジュール_2026.txt";
  await page.locator("input[name=file]").setInputFiles({ name: schedule.split("/").pop(), mimeType: "text/plain", buffer: fs.readFileSync(schedule) });
  await page.getByRole("button", { name: "添付する" }).click();
  await settle();
}

say("鈴木（管理者）", "Clay に「3月の月末締めを一人で回す」教材の下書きを頼む");
await go("/studio/new?tab=clay");
for (const label of ["月末締めってどの順番", "出荷確定の連絡は誰から", "年度末は経理から", "請求書の控えをファイル", "Q-0311"]) {
  const row = page.locator("label", { hasText: label }).first();
  if (await row.count()) await row.locator("input[type=checkbox]").check();
}
await page.getByPlaceholder("例：月末締めを一人で回す").fill("3月の月末締めを一人で回す");
await page.getByPlaceholder("例：3月の締めを一人でやる前に見てほしい。").fill("3月の締めの前の週にもう一度見てください。当日は伊藤さんが横にいます。");
await page.locator("select[name=courseId]").selectOption({ label: "月末締め" });
await shot("create-with-clay", true);
await page.getByRole("button", { name: "Clay に下書きを頼む" }).click();
await page.waitForURL("**/studio/lesson/**");
await settle();
await page.getByRole("button", { name: "配布する" }).click();
await settle();

say("鈴木（管理者）", "記録に残っていない知識を一つ足す");
await go("/studio/new?tab=knowledge");
await page.locator("select[name=type]").selectOption("contact");
await page.locator("input[name=topic]").fill("月末締め");
await page.locator("input[name=title]").fill("月末に出荷確定の連絡が19時を過ぎても来ないときは？");
await page.locator("textarea[name=body]").fill("第1センターの事務所（内線 3105）に電話して、出荷が終わっているかを聞く。小林さんが不在なら夜勤リーダーに聞く。確認が取れるまで売上確定は押さない。");
await page.getByRole("button", { name: "ナレッジを足す" }).click();
await settle();

say("鈴木（管理者）", "すべて配布する");
await go("/studio");
await page.getByRole("button", { name: "すべて配布" }).click();
await settle();
await shot("studio-distributed", true);

// ---- 4. Newcomer
say("佐藤（新人）", "教材を開く");
await go("/");
await shot("home", true);
await page.getByRole("link", { name: /この課の仕事の全体像/ }).first().click();
await page.waitForURL("**/watch/**");
await settle();
await shot("watch-step1");
let steps = 0;
for (let i = 0; i < 30; i++) {
  const radio = page.getByRole("radio").first();
  if ((await radio.count()) && !(await radio.isDisabled())) {
    await page.getByRole("radio").nth(1).click();
    await page.waitForTimeout(100);
    if (!globalThis.quizShot) {
      globalThis.quizShot = true;
      await shot("watch-quiz");
    }
  }
  const next = page.getByRole("button", { name: "次へ" });
  if (await next.isDisabled()) break;
  await next.click();
  await page.waitForTimeout(80);
  steps += 1;
  if (steps === 1) await shot("watch-map");
}
await shot("watch-end");
say("佐藤（新人）", "月末締めの教材で確認問題に答える");
await go("/");
await page.getByRole("link", { name: /月末締めってどの順番/ }).first().click();
await page.waitForURL("**/watch/**");
await settle();
for (let i = 0; i < 12; i++) {
  if (await page.getByRole("radio").count()) {
    await page.getByRole("radio").first().click();
    await page.waitForTimeout(100);
    await shot("watch-quiz");
    break;
  }
  await page.getByRole("button", { name: "次へ" }).click();
  await page.waitForTimeout(80);
}
await page.getByPlaceholder("この教材で分からなかったことを聞いてください").fill("ヤマセ商事の発注はケースと個数のどっちで入力しますか？");
await page.getByRole("button", { name: "聞く" }).click();
await page.getByText(/Clay.*ナレッジから/).first().waitFor({ timeout: 15000 });
await page.locator("section", { hasText: "Clay に聞く" }).first().scrollIntoViewIfNeeded();
await shot("ask-in-lesson");

say("佐藤（新人）", "年末の教材で、管理者が添付した納品スケジュールを開く");
await go("/");
await page.getByRole("link", { name: /当日出荷の締め/ }).first().click();
await page.waitForURL("**/watch/**");
await settle();
const att = page.locator("summary", { hasText: "年末年始の納品スケジュール表" });
if (await att.count()) {
  await att.click();
  await att.scrollIntoViewIfNeeded();
  await shot("watch-attachment");
}

say("佐藤（新人）", "受注入力の前に、作業前チェックを使う");
await go("/check?q=" + encodeURIComponent("ヤマセ商事の受注を入力する"));
await shot("check", true);

await go("/ask");
await page.getByRole("textbox").fill("代わりの商品を出してほしいと得意先に言われたら？");
await page.getByRole("button", { name: "聞く" }).click();
await page.getByText(/Clay.*ナレッジから/).first().waitFor({ timeout: 15000 });
await shot("ask");

// Phone width, the two screens a newcomer uses most.
await page.setViewportSize({ width: 390, height: 844 });
await go("/");
await shot("phone-home");
const first = await page.locator("a[href^='/watch/']").first().getAttribute("href");
await go(first);
await shot("phone-watch");

await browser.close();
