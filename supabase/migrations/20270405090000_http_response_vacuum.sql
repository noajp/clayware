-- pg_net の応答の記録（net._http_response）を毎日 VACUUM する。
--
-- pg_net のワーカーは、6 時間を過ぎた応答を自分で消すが、消した件数を統計に
-- 出さない。自動 VACUUM はその統計を見て動くので一度も動かず、毎分の
-- automations-tick の応答が消えた跡がたまり続けて、360 行で 27MB になっていた。
-- VACUUM は跡を次の行に使い回せるようにし、末尾の空きを OS に返す。
--
-- pg_cron や pg_net のない DB（PR のプレビュー用ブランチ）では何もしない。
do $migration$
begin
  if to_regclass('cron.job') is null or to_regclass('net._http_response') is null then
    raise notice 'http response vacuum skipped: pg_cron or pg_net not present'; return;
  end if;

  if exists (select 1 from cron.job where jobname = 'http-response-vacuum-daily') then
    perform cron.unschedule('http-response-vacuum-daily');
  end if;
  -- 毎日 3:30 UTC。cron の記録の片付け（3:15）と重ねない。
  perform cron.schedule(
    'http-response-vacuum-daily',
    '30 3 * * *',
    $cron$vacuum net._http_response$cron$
  );
end
$migration$;
