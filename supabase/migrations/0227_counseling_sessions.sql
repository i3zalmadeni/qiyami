-- 0227: جلسات الإرشاد الطلابي (فردية وجماعية). سرية: للموجه الطلابي فقط، والكتابة والقراءة عبر الدوال.
create table if not exists public.qm_cs_topics (
  id uuid primary key default gen_random_uuid(),
  name_ar text not null unique,
  is_active boolean not null default true,
  sort_order int not null default 100
);
create table if not exists public.qm_cs_sessions (
  id uuid primary key default gen_random_uuid(),
  no bigint generated always as identity,
  kind text not null check (kind in ('individual', 'group')),
  session_date date not null,
  session_time time,
  duration_min int check (duration_min between 5 and 240),
  location text,
  source text check (source in ('self', 'teacher', 'agent', 'parent', 'counselor', 'incident', 'other')),
  topic_id uuid references public.qm_cs_topics(id),
  summary text,
  actions text[] not null default '{}',
  action_note text,
  recommendations text,
  follow_up_date date,
  outcome text not null default 'follow' check (outcome in ('closed', 'follow', 'referred')),
  counselor_id uuid not null references public.staff_members(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.qm_cs_students (
  session_id uuid not null references public.qm_cs_sessions(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  primary key (session_id, student_id)
);
create index if not exists qm_cs_students_ix on public.qm_cs_students (student_id);
create index if not exists qm_cs_sessions_date_ix on public.qm_cs_sessions (session_date desc);
alter table public.qm_cs_topics enable row level security;
alter table public.qm_cs_sessions enable row level security;
alter table public.qm_cs_students enable row level security;

insert into public.qm_cs_topics (name_ar, sort_order) values
  ('سلوكي', 10), ('دراسي وتحصيلي', 20), ('اجتماعي وعلاقات الأقران', 30), ('نفسي وانفعالي', 40), ('أسري', 50),
  ('تأخر وغياب', 60), ('صحي', 70), ('تفوق وموهبة', 80), ('توجيه تعليمي ومهني', 90), ('تكيّف مدرسي', 100)
on conflict (name_ar) do nothing;

create or replace function public.qm_cs_can() returns boolean language sql stable security definer set search_path = '' as $f$
  select public.qm_me() is not null and public.qm_has('counselor') $f$;

create or replace function public.qm_cs_topics_list() returns jsonb language plpgsql stable security definer set search_path = '' as $f$
begin
  if not public.qm_cs_can() then raise exception 'forbidden'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name_ar', t.name_ar) order by t.sort_order, t.name_ar) from public.qm_cs_topics t where t.is_active), '[]'::jsonb);
end $f$;

create or replace function public.qm_cs_save(p_id uuid, p_kind text, p_date date, p_time time, p_duration int, p_location text, p_source text, p_topic uuid,
  p_summary text, p_actions text[], p_action_note text, p_recommend text, p_follow date, p_outcome text, p_students uuid[])
returns jsonb language plpgsql security definer set search_path = '' as $f$
declare me uuid := public.qm_me(); sid uuid; ids uuid[]; acts text[]; v_id uuid; v_no bigint; today date := (now() at time zone 'Asia/Riyadh')::date;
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
    insert into public.qm_cs_sessions (kind, session_date, session_time, duration_min, location, source, topic_id, summary, actions, action_note, recommendations, follow_up_date, outcome, counselor_id)
    values (p_kind, p_date, p_time, p_duration, nullif(btrim(coalesce(p_location, '')), ''), p_source, p_topic, nullif(btrim(coalesce(p_summary, '')), ''), acts,
      nullif(btrim(coalesce(p_action_note, '')), ''), nullif(btrim(coalesce(p_recommend, '')), ''), p_follow, p_outcome, me) returning id, no into v_id, v_no;
  else
    update public.qm_cs_sessions set kind = p_kind, session_date = p_date, session_time = p_time, duration_min = p_duration, location = nullif(btrim(coalesce(p_location, '')), ''),
      source = p_source, topic_id = p_topic, summary = nullif(btrim(coalesce(p_summary, '')), ''), actions = acts, action_note = nullif(btrim(coalesce(p_action_note, '')), ''),
      recommendations = nullif(btrim(coalesce(p_recommend, '')), ''), follow_up_date = p_follow, outcome = p_outcome, updated_at = now()
    where id = p_id returning id, no into v_id, v_no;
    if v_id is null then raise exception 'not_found'; end if;
    delete from public.qm_cs_students where session_id = v_id;
  end if;
  insert into public.qm_cs_students (session_id, student_id) select v_id, unnest(ids);
  perform public.qm_audit(case when p_id is null then 'cs_add' else 'cs_update' end, 'qm_cs_sessions', v_id, null, jsonb_build_object('kind', p_kind, 'students', coalesce(array_length(ids, 1), 0)));
  return jsonb_build_object('id', v_id, 'no', v_no);
end $f$;

create or replace function public.qm_cs_list(p_q text default null, p_kind text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $f$
declare k text := nullif(btrim(coalesce(p_q, '')), '');
begin
  if not public.qm_cs_can() then raise exception 'forbidden'; end if;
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
  if not public.qm_cs_can() then raise exception 'forbidden'; end if;
  select s.*, t.name_ar as topic, (select full_name from public.staff_members where id = s.counselor_id) as counselor into r
    from public.qm_cs_sessions s left join public.qm_cs_topics t on t.id = s.topic_id where s.id = p_id;
  if not found then raise exception 'not_found'; end if;
  return jsonb_build_object('id', r.id, 'no', r.no, 'kind', r.kind, 'session_date', r.session_date, 'session_time', r.session_time, 'duration_min', r.duration_min, 'location', r.location,
    'source', r.source, 'topic_id', r.topic_id, 'topic', r.topic, 'summary', r.summary, 'actions', to_jsonb(r.actions), 'action_note', r.action_note, 'recommendations', r.recommendations,
    'follow_up_date', r.follow_up_date, 'outcome', r.outcome, 'counselor', r.counselor,
    'students', coalesce((select jsonb_agg(jsonb_build_object('id', st.id, 'name', st.full_name, 'grade', e.grade, 'section', e.section) order by st.full_name)
      from public.qm_cs_students cs join public.students st on st.id = cs.student_id
      left join lateral (select * from public.qm_enrolled() q where q.student_id = st.id limit 1) e on true where cs.session_id = r.id), '[]'::jsonb));
end $f$;

revoke all on function public.qm_cs_can(), public.qm_cs_topics_list(), public.qm_cs_list(text, text), public.qm_cs_get(uuid),
  public.qm_cs_save(uuid, text, date, time, int, text, text, uuid, text, text[], text, text, date, text, uuid[]) from public, anon;
grant execute on function public.qm_cs_can(), public.qm_cs_topics_list(), public.qm_cs_list(text, text), public.qm_cs_get(uuid),
  public.qm_cs_save(uuid, text, date, time, int, text, text, uuid, text, text[], text, text, date, text, uuid[]) to authenticated;
