import { importFiles, loadSampleTeam, updateTeam } from "@/app/actions";
import { FileField } from "@/components/app/fields";
import { ClayMark } from "@/components/app/marks";
import { PageHead } from "@/components/app/page-head";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { readStore } from "@/lib/store";
import { SOURCE_KIND_LABEL } from "@/lib/types";

export default function Sources() {
  const s = readStore();
  return (
    <div className="pb-16">
      <PageHead title="取り込み" sub="チームのやり取りが残っているものを、エクスポートしたファイルのまま入れてください。Clay が読んでナレッジにします。" />

      <section className="mt-6 max-w-[760px] px-4 sm:px-6">
        <form action={importFiles} className="flex flex-col gap-3">
          <FileField name="files" multiple accept=".json,.csv,.md,.markdown,.txt,.eml" label="取り込むファイルを選ぶ（いくつでも）" />
          <ul className="grid gap-x-6 gap-y-1 text-small text-ink-3 sm:grid-cols-2">
            <li>チャット：Slack のエクスポート（チャンネルごとの日付の JSON と users.json）</li>
            <li>台帳：問い合わせ・クレーム・チケットの CSV（件名・内容・対応内容の列）</li>
            <li>チェック記録：差し戻し・指摘の CSV（指摘内容の列）、GitHub のレビュー JSON</li>
            <li>文書：マニュアル・議事録・用語集・メモ（Markdown / テキスト）、メール（.eml）</li>
          </ul>
          <div className="flex flex-wrap gap-2">
            <Button type="submit">
              <ClayMark size={16} />
              取り込んで Clay に渡す
            </Button>
          </div>
        </form>
        <form action={loadSampleTeam} className="mt-4 flex flex-wrap items-center gap-2 text-small text-ink-3">
          <span>試すだけなら：</span>
          <Button variant="link" size="sm" type="submit">
            架空のチーム（北辰食品 営業部 受注課）の素材で最初からやり直す
          </Button>
        </form>
      </section>

      {s.sources.length > 0 && (
        <section className="mt-8 px-4 sm:px-6">
          <h2 className="label mb-2">取り込んだもの</h2>
          <table className="w-full max-w-[760px] text-body">
            <thead>
              <tr className="text-left text-small text-ink-3">
                <th className="py-1 font-normal">種類</th>
                <th className="py-1 font-normal">名前</th>
                <th className="py-1 text-right font-normal">素材</th>
                <th className="py-1 pl-4 font-normal">取り込んだ日時</th>
              </tr>
            </thead>
            <tbody>
              {s.sources.map((x) => (
                <tr key={x.id} className="border-t border-line">
                  <td className="py-1.5 pr-3 text-small text-ink-3">{SOURCE_KIND_LABEL[x.kind]}</td>
                  <td className="py-1.5 pr-3">{x.name}</td>
                  <td className="tnum py-1.5 text-right">{x.itemCount}</td>
                  <td className="tnum py-1.5 pl-4 text-small text-ink-3">{new Date(x.importedAt).toLocaleString("ja-JP")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <section className="mt-8 max-w-[760px] px-4 sm:px-6">
        <h2 className="label mb-2">チームと目標</h2>
        <form action={updateTeam} className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1">
            <span className="text-small text-ink-3">会社</span>
            <Input name="company" defaultValue={s.team.company} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-small text-ink-3">チーム</span>
            <Input name="name" defaultValue={s.team.name} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-small text-ink-3">新人</span>
            <Input name="newcomer" defaultValue={s.team.newcomer} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-small text-ink-3">管理者</span>
            <Input name="manager" defaultValue={s.team.manager} />
          </label>
          <label className="flex flex-col gap-1 sm:col-span-2">
            <span className="text-small text-ink-3">新人の目標（教材の一覧の上に出ます）</span>
            <Input name="goal" defaultValue={s.team.goal} />
          </label>
          <div>
            <Button type="submit" variant="outline" size="sm">
              保存
            </Button>
          </div>
        </form>
      </section>

      {s.log.length > 0 && (
        <section className="mt-8 px-4 sm:px-6">
          <h2 className="label mb-2">Clay と管理者の作業の記録</h2>
          <ol className="flex max-w-[760px] flex-col text-body">
            {[...s.log].reverse().slice(0, 30).map((e, i) => (
              <li key={i} className="grid grid-cols-[112px_1fr] gap-3 border-t border-line py-1.5">
                <span className="tnum text-small text-ink-3">{new Date(e.at).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
                <span className="text-ink-2">{e.message}</span>
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}
