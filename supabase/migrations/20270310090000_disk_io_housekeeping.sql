-- Disk IO を減らすための、DB の定期的な片付け。
--
-- 1. クエリ統計（pg_stat_statements）を週に一度リセットする。統計の文が数 MB に
--    たまると、Supabase の監視が統計を読むたびに work_mem（NANO では約 2MB）から
--    あふれて一時ファイルを書き、誰も使っていなくても 1 日に十数 GB を書いていた。
--    リセットで止まることを本番で確かめた（5 分で 50MB → 0）。ダッシュボードの
--    Query Performance は最大 1 週間分になる。
-- 2. pg_cron の実行記録（cron.job_run_details）は 7 日より古いものを毎日消す。
--    毎分の automations-tick の記録が消されずにたまり続けていた。
--
-- pg_cron や pg_stat_statements のない DB（PR のプレビュー用ブランチ）では何もしない。
do $migration$
begin
  if to_regclass('cron.job') is null then
    raise notice 'disk io housekeeping skipped: pg_cron not present'; return;
  end if;

  if exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'extensions' and p.proname = 'pg_stat_statements_reset'
  ) then
    if exists (select 1 from cron.job where jobname = 'query-stats-reset-weekly') then
      perform cron.unschedule('query-stats-reset-weekly');
    end if;
    -- 日曜 18:00 UTC（月曜 3:00 JST）。
    perform cron.schedule(
      'query-stats-reset-weekly',
      '0 18 * * 0',
      $cron$select extensions.pg_stat_statements_reset()$cron$
    );
  else
    raise notice 'query stats reset skipped: pg_stat_statements not present';
  end if;

  if exists (select 1 from cron.job where jobname = 'cron-history-cleanup-daily') then
    perform cron.unschedule('cron-history-cleanup-daily');
  end if;
  -- 毎日 3:15 UTC。ほかの日次の仕事（1:00・2:00）と重ねない。
  perform cron.schedule(
    'cron-history-cleanup-daily',
    '15 3 * * *',
    $cron$delete from cron.job_run_details where end_time < now() - interval '7 days'$cron$
  );
end
$migration$;
