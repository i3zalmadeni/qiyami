-- 0228: مدير النواة يطّلع على جلسات الإرشاد وتفاصيلها (قراءة فقط). الإنشاء والتعديل للموجه الطلابي وحده.
create or replace function public.qm_cs_can_read() returns boolean language sql stable security definer set search_path = '' as $f$
  select public.qm_me() is not null and (public.qm_has('counselor') or public.qm_is_admin()) $f$;

create or replace function public.qm_cs_list(p_q text default null, p_kind text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $f$
declare k text := nullif(btrim(coalesce(p_q, '')), '');
begin
  if not public.qm_cs_can_read() then raise exception 'forbidden'; end if;
  return coalesce((select jsonb_agg(x order by x.session_date desc, x.created_at desc) from (
    select s.id, s.no, s.kind, s.session_date, s.session_time, s.outcome, s.follow_up_date, s.created_at, t.name_ar as topic,
      (select jsonb_agg(jsonb_build_object('id', st.id, 'name', st.full_name, 'grade', e.grade, 'section', e.section) order by st.full_name)
        from public.qm_cs_students cs join public.students st on st.id = cs.student_id
        left join lateral (select * from public.qm_enrolled() q where q.student_id = st.id limit 1) e on true where cs.session_id = s.id) as students
    from public.qm_cs_sessions s left join public.qm_cs_topics t on t.id = s.topic_id
    where (p_kind is null or s.kind = p_kind)
      and (k is null or exists (select 1 from public.qm_cs_students cs join public.students st on st.id = cs.student_id where cs.session_id = s.id and position(lower(k) in lower(st.full_name)) > 0))
    order by s.session_date desc, s.created_at desc limit 200) x), '[]'::jsonb);
end $f$;

create or replace function public.qm_cs_get(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $f$
declare r record;
begin
  if not public.qm_cs_can_read() then raise exception 'forbidden'; end if;
  select s.*, t.name_ar as topic, (select full_name from public.staff_members where id = s.counselor_id) as counselor into r
    from public.qm_cs_sessions s left join public.qm_cs_topics t on t.id = s.topic_id where s.id = p_id;
  if not found then raise exception 'not_found'; end if;
  return jsonb_build_object('id', r.id, 'no', r.no, 'kind', r.kind, 'session_date', r.session_date, 'session_time', r.session_time, 'duration_min', r.duration_min, 'location', r.location,
    'source', r.source, 'topic_id', r.topic_id, 'topic', r.topic, 'summary', r.summary, 'actions', to_jsonb(r.actions), 'action_note', r.action_note, 'recommendations', r.recommendations,
    'follow_up_date', r.follow_up_date, 'outcome', r.outcome, 'counselor', r.counselor, 'can_edit', public.qm_cs_can(),
    'students', coalesce((select jsonb_agg(jsonb_build_object('id', st.id, 'name', st.full_name, 'grade', e.grade, 'section', e.section) order by st.full_name)
      from public.qm_cs_students cs join public.students st on st.id = cs.student_id
      left join lateral (select * from public.qm_enrolled() q where q.student_id = st.id limit 1) e on true where cs.session_id = r.id), '[]'::jsonb));
end $f$;

revoke all on function public.qm_cs_can_read() from public, anon;
grant execute on function public.qm_cs_can_read() to authenticated;
