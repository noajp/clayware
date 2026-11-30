# ELE_GAP-033 の kernel の確かめ

`supabase/migrations/20270211090000_sustainment_step_assignees.sql`（段階の assignee と期間つきの委任）を、スキーマのある Postgres で流すためのもの。`stub.sql` は ledger の migration が要る最小の表と `auth.uid()` の代わり、`scenario.sql` は S004 の C4・C2 を流す。

```bash
D=$(mktemp -d)
initdb -D $D/pg -U postgres -A trust && pg_ctl -D $D/pg -o "-p 54329 -k $D" -l $D/pg.log start
P="psql -h $D -p 54329 -U postgres -v ON_ERROR_STOP=1 -q"
$P -f stub.sql
for m in 20270127090000_sustainment_records 20270206090000_sustainment_approvals 20270208090000_sustainment_append_after \
         20270209090000_sustainment_approval_routes 20270211090000_sustainment_step_assignees; do
  $P -f ../../../../supabase/migrations/$m.sql
done
psql -h $D -p 54329 -U postgres -f scenario.sql
pg_ctl -D $D/pg stop
```

期待する結果：

| 行 | 期待 |
|---|---|
| `t01_own_claim_refused` | refused（主張を書いた本人） |
| `t02_q2` / `t01_q2` | refused / ok step=1 final=t |
| `t02_q3_unconfirmed`・`t02_confirms_own_hand_over` | refused・refused |
| `t01_confirms_hand_over` | ok |
| `t02_q3` | ok step=1 final=f for=T01 の user via=委任の id（渡した偽の on_behalf_of は消える） |
| `t01_q3_step2` / `m01_q3_step2` | refused / ok step=2 final=t |
| `t01_confirms_past_hand_over` | ok |
| `t02_q4_outside` | refused（期間の外） |
| C2 の通知 | T01 だけ |
| `clay_on_tl_step` | refused（人の段階） |
| `t01_q5` / `t02_q5` | refused / ok（訂正の後の TL） |
| `assert_on_behalf_dropped` | 空 |
