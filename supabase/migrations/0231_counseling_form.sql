-- 0231: نموذج الجلسة بالقوائم: تفاصيل منظمة مع تعليق الموجه لكل نقطة، وتوقيع الطالب بالاطلاع
alter table public.qm_cs_sessions add column if not exists details jsonb not null default '{}'::jsonb;

create table if not exists public.qm_cs_signatures (
  session_id uuid not null references public.qm_cs_sessions(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  signature text not null,
  signed_at timestamptz not null default now(),
  signed_by uuid references public.staff_members(id),
  primary key (session_id, student_id)
);
alter table public.qm_cs_signatures enable row level security;

drop function if exists public.qm_cs_save(uuid, text, date, time, int, text, text, uuid, text, text[], text, text, date, text, uuid[]);
create or replace function public.qm_cs_save(p_id uuid, p_kind text, p_date date, p_time time, p_duration int, p_location text, p_source text, p_topic uuid,
  p_summary text, p_actions text[], p_action_note text, p_recommend text, p_follow date, p_outcome text, p_students uuid[], p_details jsonb default '{}'::jsonb, p_signatures jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $f$
declare me uuid := public.qm_me(); sid uuid; ids uuid[]; acts text[]; v_id uuid; v_no bigint; today date := (now() at time zone 'Asia/Riyadh')::date; sg record; sgt text; det jsonb := p_details;
begin
  if not public.qm_cs_can() then raise exception 'forbidden'; end if;
  if p_kind is null or p_kind not in ('individual', 'group') then raise exception 'type_invalid'; end if;
  if p_date is null or p_date > today then raise exception 'date_future'; end if;
  if p_topic is null or not exists (select 1 from public.qm_cs_topics where id = p_topic) then raise exception 'type_invalid'; end if;
  if p_outcome is null or p_outcome not in ('closed', 'follow', 'referred') then raise exception 'type_invalid'; end if;
  if p_source is not null and p_source not in ('self', 'teacher', 'agent', 'parent', 'counselor', 'incident', 'other') then raise exception 'type_invalid'; end if;
  if p_duration is not null and p_duration not between 5 and 240 then raise exception 'type_invalid'; end if;
  if p_follow is not null and p_follow < today then raise exception 'follow_past'; end if;
  if char_length(coalesce(p_summary, '')) > 4000 or char_length(coalesce(p_action_note, '')) > 1500 or char_length(coalesce(p_recommend, '')) > 1500 or char_length(coalesce(p_location, '')) > 100 then raise exception 'text_too_long'; end if;
  if det is null or jsonb_typeof(det) <> 'object' then det := '{}'::jsonb; end if;
  if char_length(det::text) > 20000 then raise exception 'text_too_long'; end if;
  select array_agg(distinct x) into ids from unnest(coalesce(p_students, '{}')) x where x is not null;
  if p_kind = 'individual' and coalesce(array_length(ids, 1), 0) <> 1 then raise exception 'cs_individual_one'; end if;
  if p_kind = 'group' and coalesce(array_length(ids, 1), 0) < 2 then raise exception 'cs_group_min'; end if;
  if coalesce(array_length(ids, 1), 0) > 40 then raise exception 'too_many'; end if;
  foreach sid in array ids loop
    if not exists (select 1 from public.qm_enrolled() where student_id = sid) then raise exception 'student_not_enrolled'; end if;
  end loop;
  select coalesce(array_agg(distinct a), '{}') into acts from unnest(coalesce(p_actions, '{}')) a
    where a = any (array['listen','assess','behavior_plan','contract','study','social','parent','teachers','agent','referral','support_case','follow_up']);
  if p_id is null then
    insert into public.qm_cs_sessions (kind, session_date, session_time, duration_min, location, source, topic_id, summary, actions, action_note, recommendations, follow_up_date, outcome, counselor_id, details)
    values (p_kind, p_date, p_time, p_duration, nullif(btrim(coalesce(p_location, '')), ''), p_source, p_topic, nullif(btrim(coalesce(p_summary, '')), ''), acts,
      nullif(btrim(coalesce(p_action_note, '')), ''), nullif(btrim(coalesce(p_recommend, '')), ''), p_follow, p_outcome, me, det) returning id, no into v_id, v_no;
  else
    update public.qm_cs_sessions set kind = p_kind, session_date = p_date, session_time = p_time, duration_min = p_duration, location = nullif(btrim(coalesce(p_location, '')), ''),
      source = p_source, topic_id = p_topic, summary = nullif(btrim(coalesce(p_summary, '')), ''), actions = acts, action_note = nullif(btrim(coalesce(p_action_note, '')), ''),
      recommendations = nullif(btrim(coalesce(p_recommend, '')), ''), follow_up_date = p_follow, outcome = p_outcome, details = det, updated_at = now()
    where id = p_id returning id, no into v_id, v_no;
    if v_id is null then raise exception 'not_found'; end if;
    delete from public.qm_cs_students where session_id = v_id;
  end if;
  insert into public.qm_cs_students (session_id, student_id) select v_id, unnest(ids);
  delete from public.qm_cs_signatures where session_id = v_id and not (student_id = any (ids));
  if p_signatures is not null and jsonb_typeof(p_signatures) = 'object' then
    for sg in select key, value from jsonb_each(p_signatures) loop
      begin sid := sg.key::uuid; exception when others then raise exception 'type_invalid'; end;
      if not (sid = any (ids)) then continue; end if;
      if jsonb_typeof(sg.value) = 'null' then
        delete from public.qm_cs_signatures where session_id = v_id and student_id = sid;
      else
        sgt := sg.value #>> '{}';
        if sgt is null or sgt !~ '^data:image/png;base64,[A-Za-z0-9+/=]+$' or char_length(sgt) > 150000 then raise exception 'type_invalid'; end if;
        insert into public.qm_cs_signatures (session_id, student_id, signature, signed_by) values (v_id, sid, sgt, me)
        on conflict (session_id, student_id) do update set signature = excluded.signature, signed_at = now(), signed_by = excluded.signed_by;
      end if;
    end loop;
  end if;
  perform public.qm_audit(case when p_id is null then 'cs_add' else 'cs_update' end, 'qm_cs_sessions', v_id, null, jsonb_build_object('kind', p_kind, 'students', coalesce(array_length(ids, 1), 0)));
  return jsonb_build_object('id', v_id, 'no', v_no);
end $f$;

create or replace function public.qm_cs_list(p_q text default null, p_kind text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $f$
declare k text := nullif(btrim(coalesce(p_q, '')), '');
begin
  if not public.qm_cs_can_read() then raise exception 'forbidden'; end if;
  return coalesce((select jsonb_agg(x order by x.session_date desc, x.created_at desc) from (
    select s.id, s.no, s.kind, s.session_date, s.session_time, s.outcome, s.follow_up_date, s.created_at, t.name_ar as topic,
      (select count(*) from public.qm_cs_signatures sg where sg.session_id = s.id) as signed,
      (select jsonb_agg(jsonb_build_object('id', st.id, 'name', st.full_name, 'grade', e.grade, 'section', e.section) order by st.full_name)
        from public.qm_cs_students cs join public.students st on st.id = cs.student_id
        left join lateral (select * from public.qm_enrolled() q where q.student_id = st.id limit 1) e on true where cs.session_id = s.id) as students
    from public.qm_cs_sessions s left join public.qm_cs_topics t on t.id = s.topic_id
    where (p_kind is null or s.kind = p_kind)
      and (k is null or exists (select 1 from public.qm_cs_students cs join public.students st on st.id = cs.student_id where cs.session_id = s.id and position(lower(k) in lower(st.full_name)) > 0))
    order by s.session_date desc, s.created_at desc limit 200) x), '[]'::jsonb);
end $f$;

create or replace function public.qm_cs_get(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $f$
declare r record; me uuid := public.qm_me();
begin
  if not public.qm_cs_can_read() then raise exception 'forbidden'; end if;
  select s.*, t.name_ar as topic, (select full_name from public.staff_members where id = s.counselor_id) as counselor into r
    from public.qm_cs_sessions s left join public.qm_cs_topics t on t.id = s.topic_id where s.id = p_id;
  if not found then raise exception 'not_found'; end if;
  if not exists (select 1 from public.qm_cs_views where session_id = p_id and viewer_id = me and viewed_at > now() - interval '10 minutes') then
    insert into public.qm_cs_views (session_id, viewer_id) values (p_id, me);
  end if;
  return jsonb_build_object('id', r.id, 'no', r.no, 'kind', r.kind, 'session_date', r.session_date, 'session_time', r.session_time, 'duration_min', r.duration_min, 'location', r.location,
    'source', r.source, 'topic_id', r.topic_id, 'topic', r.topic, 'summary', r.summary, 'actions', to_jsonb(r.actions), 'action_note', r.action_note, 'recommendations', r.recommendations,
    'follow_up_date', r.follow_up_date, 'outcome', r.outcome, 'counselor', r.counselor, 'can_edit', public.qm_cs_can(), 'details', r.details,
    'signatures', coalesce((select jsonb_object_agg(sg.student_id::text, jsonb_build_object('data', sg.signature, 'at', sg.signed_at)) from public.qm_cs_signatures sg where sg.session_id = r.id), '{}'::jsonb),
    'students', coalesce((select jsonb_agg(jsonb_build_object('id', st.id, 'name', st.full_name, 'grade', e.grade, 'section', e.section) order by st.full_name)
      from public.qm_cs_students cs join public.students st on st.id = cs.student_id
      left join lateral (select * from public.qm_enrolled() q where q.student_id = st.id limit 1) e on true where cs.session_id = r.id), '[]'::jsonb));
end $f$;

revoke all on function public.qm_cs_save(uuid, text, date, time, int, text, text, uuid, text, text[], text, text, date, text, uuid[], jsonb, jsonb) from public, anon;
grant execute on function public.qm_cs_save(uuid, text, date, time, int, text, text, uuid, text, text[], text, text, date, text, uuid[], jsonb, jsonb) to authenticated;
