-- Issue #1234: page-level provenance may change without changing a Shochiku
-- sale. Keep the existing rejection/authority checks; add a narrow exception
-- only for known unresolved ticket proposals with a structured sale milestone.
do $migration$
declare
  v_original text;
  v_needle text := $needle$and judged.content_hash = incoming.content_hash$needle$;
begin
  select pg_catalog.pg_get_functiondef(
    'public.commit_official_import_candidate_batch(uuid,text,jsonb)'::regprocedure
  ) into v_original;
  if position(v_needle in v_original) = 0
    or position(v_needle in substring(v_original from position(v_needle in v_original) + length(v_needle))) > 0 then
    raise exception 'unexpected official import rejection suppression definition';
  end if;
  execute replace(v_original, v_needle, $replacement$and (
          judged.content_hash = incoming.content_hash
          or (
            incoming.source_id = 'ticket.shochiku.schedule'
            and incoming.candidate_kind = 'ticket_opportunity'
            and nullif(btrim(incoming.official_external_id), '') is not null
            and incoming.proposal_version = 'ticket_opportunity.v1'
            and incoming.review_status = 'blocked_for_identity_review'
            and incoming.resolved_event_id is null
            and incoming.resolved_ticket_opportunity_id is null
            and judged.resolved_event_id is null
            and judged.resolved_ticket_opportunity_id is null
            and judged.proposal = incoming.proposal
            and incoming.proposal->'milestones'
              = jsonb_build_array(incoming.proposal->'milestones'->0)
            and incoming.proposal->'milestones'->0->>'type' = 'sale_start'
            and case incoming.proposal->'milestones'->0->>'precision'
              when 'date' then jsonb_typeof(incoming.proposal->'milestones'->0->'date') = 'string'
                and nullif(btrim(incoming.proposal->'milestones'->0->>'date'), '') is not null
              when 'datetime' then jsonb_typeof(incoming.proposal->'milestones'->0->'at') = 'string'
                and nullif(btrim(incoming.proposal->'milestones'->0->>'at'), '') is not null
              when 'window' then jsonb_typeof(incoming.proposal->'milestones'->0->'startsAt') = 'string'
                and jsonb_typeof(incoming.proposal->'milestones'->0->'endsAt') = 'string'
                and nullif(btrim(incoming.proposal->'milestones'->0->>'startsAt'), '') is not null
                and nullif(btrim(incoming.proposal->'milestones'->0->>'endsAt'), '') is not null
              else false
            end
          )
        )$replacement$);
end;
$migration$;
