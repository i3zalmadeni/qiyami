-- 0232: دراسة الحالة للموجه الطلابي (قراءة: الموجه والمدير والوكيل ومدير النواة، كتابة: من له cs_add)
create table if not exists public.qm_cs_cases (
  id uuid primary key default gen_random_uuid(),
  no bigint generated always as identity,
  student_id uuid not null references public.students(id) on delete cascade,
  case_date date not null,
  status text not null default 'study' check (status in ('study', 'executing', 'closed')),
  priority text not null default 'normal' check (priority in ('normal', 'medium', 'urgent')),
  details jsonb not null default '{}'::jsonb,
  counselor_id uuid references public.staff_members(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists qm_cs_cases_student_ix on public.qm_cs_cases (student_id);
alter table public.qm_cs_cases enable row level security;

create or replace function public.qm_case_save(p_id uuid, p_student uuid, p_date date, p_status text, p_priority text, p_details jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $f$
declare me uuid := public.qm_me(); v_id uuid; v_no bigint; today date := (now() at time zone 'Asia/Riyadh')::date; det jsonb := p_details;
begin
  if not public.qm_cs_can() then raise exception 'forbidden'; end if;
  if p_date is null or p_date > today then raise exception 'date_future'; end if;
  if p_status not in ('study', 'executing', 'closed') or p_priority not in ('normal', 'medium', 'urgent') then raise exception 'type_invalid'; end if;
  if det is null or jsonb_typeof(det) <> 'object' or char_length(det::text) > 40000 then raise exception 'text_too_long'; end if;
  if p_student is null or not exists (select 1 from public.qm_enrolled() where student_id = p_student) then raise exception 'student_not_enrolled'; end if;
  if p_id is null then
    insert into public.qm_cs_cases (student_id, case_date, status, priority, details, counselor_id) values (p_student, p_date, p_status, p_priority, det, me) returning id, no into v_id, v_no;
  else
    update public.qm_cs_cases set student_id = p_student, case_date = p_date, status = p_status, priority = p_priority, details = det, updated_at = now() where id = p_id returning id, no into v_id, v_no;
    if v_id is null then raise exception 'not_found'; end if;
  end if;
  perform public.qm_audit(case when p_id is null then 'case_add' else 'case_update' end, 'qm_cs_cases', v_id, null, '{}'::jsonb);
  return jsonb_build_object('id', v_id, 'no', v_no);
end $f$;

create or replace function public.qm_case_list(p_q text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $f$
declare k text := nullif(btrim(coalesce(p_q, '')), '');
begin
  if not public.qm_cs_can_read() then raise exception 'forbidden'; end if;
  return coalesce((select jsonb_agg(x order by x.case_date desc, x.created_at desc) from (
    select c.id, c.no, c.case_date, c.status, c.priority, c.created_at, st.id as student_id, st.full_name as name, e.grade, e.section
    from public.qm_cs_cases c join public.students st on st.id = c.student_id
    left join lateral (select * from public.qm_enrolled() q where q.student_id = st.id limit 1) e on true
    where k is null or position(lower(k) in lower(st.full_name)) > 0
    order by c.case_date desc, c.created_at desc limit 200) x), '[]'::jsonb);
end $f$;

create or replace function public.qm_case_get(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $f$
declare r record;
begin
  if not public.qm_cs_can_read() then raise exception 'forbidden'; end if;
  select c.*, st.full_name as name, e.grade, e.section, (select full_name from public.staff_members where id = c.counselor_id) as counselor into r
    from public.qm_cs_cases c join public.students st on st.id = c.student_id
    left join lateral (select * from public.qm_enrolled() q where q.student_id = st.id limit 1) e on true where c.id = p_id;
  if not found then raise exception 'not_found'; end if;
  return jsonb_build_object('id', r.id, 'no', r.no, 'case_date', r.case_date, 'status', r.status, 'priority', r.priority, 'details', r.details, 'counselor', r.counselor, 'can_edit', public.qm_cs_can(),
    'student', jsonb_build_object('id', r.student_id, 'name', r.name, 'grade', r.grade, 'section', r.section),
    'sessions', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'no', s.no, 'kind', s.kind, 'date', s.session_date, 'topic', t.name_ar, 'actions', to_jsonb(s.actions), 'recommendations', s.recommendations, 'outcome', s.outcome, 'follow_up_date', s.follow_up_date, 'acts', coalesce(s.details -> 'acts', '{}'::jsonb)) order by s.session_date)
      from public.qm_cs_students cs join public.qm_cs_sessions s on s.id = cs.session_id left join public.qm_cs_topics t on t.id = s.topic_id where cs.student_id = r.student_id), '[]'::jsonb));
end $f$;

revoke all on function public.qm_case_save(uuid, uuid, date, text, text, jsonb), public.qm_case_list(text), public.qm_case_get(uuid) from public, anon;
grant execute on function public.qm_case_save(uuid, uuid, date, text, text, jsonb), public.qm_case_list(text), public.qm_case_get(uuid) to authenticated;
