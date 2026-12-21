-- additive-only（新規ビューの追加と grant のみ、既存オブジェクトの変更・削除なし）
-- Migration ordering: additive
-- Keep this allowlist aligned with source-registry.ts. Never echo arbitrary run IDs or source strings.
create view catalog_api.import_health
with (security_invoker = false)
as
select s.source_id, s.display_name, latest.status, latest.finished_at,
       latest.failure_classification,
       (select count(*)::integer from public.official_import_candidates c
        where c.run_id = latest.id and c.review_status = 'pending') as candidate_count,
       (select count(*)::integer from public.official_import_held_pages h
        where h.run_id = latest.id) as held_page_count,
       exists (
         select 1 from public.official_import_runs r
         where r.source_id = s.source_id and r.status = 'running'
           and (r.active_attempt_lease_expires_at is null
                or r.active_attempt_lease_expires_at <= now())
       ) as has_stale_running
from (values
  ('event.kabuki-bito.schedule', '歌舞伎美人'),
  ('event.takarazuka.revue', '宝塚歌劇 公演'),
  ('event.cynhn.calendar', 'CYNHN'),
  ('event.meme-tokyo.calendar', 'MEME TOKYO.'),
  ('event.kyurushite.schedule', 'きゅるりんってしてみて'),
  ('event.chumtoto.schedule', 'ChumToto'),
  ('event.sayostay.schedule', 'さよならステイチューン'),
  ('event.arcana-project.calendar', 'ARCANA PROJECT.'),
  ('event.pupa.schedule', 'ピューパ!!'),
  ('ticket.shochiku.schedule', '松竹 チケット'),
  ('ticket.takarazuka.revue-general-sale', '宝塚歌劇 一般発売'),
  ('ticket.takarazuka-friends.schedule-pdf', '宝塚友の会 予定表PDF'),
  ('ticket.vpass.takarazuka-east', 'Vpass 宝塚・東'),
  ('ticket.vpass.takarazuka-west', 'Vpass 宝塚・西')
) as s(source_id, display_name)
left join lateral (
  select r.id, r.status, r.finished_at, r.failure_classification
  from public.official_import_runs r
  where r.source_id = s.source_id
  order by r.started_at desc, r.id desc
  limit 1
) latest on true;

revoke all on catalog_api.import_health from public, anon, authenticated;
grant select on catalog_api.import_health to catalog_api_reader;
