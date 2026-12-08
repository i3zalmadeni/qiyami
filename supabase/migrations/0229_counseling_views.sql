-- 0229: اطلاع مدير المدرسة ووكيل شؤون الطلاب ومدير النواة والموجه على جلسات الإرشاد، مع سجل مشاهدة
-- مدير المدرسة (principal) ومدير النواة (core_admin) داخلان في qm_is_admin. الإنشاء والتعديل للموجه الطلابي وحده.
create or replace function public.qm_cs_can_read() returns boolean language sql stable security definer set search_path = '' as $f$
  select public.qm_me() is not null and (public.qm_has('counselor') or public.qm_has('agent') or public.qm_is_admin()) $f$;

create table if not exists public.qm_cs_views (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.qm_cs_sessions(id) on delete cascade,
  viewer_id uuid not null references public.staff_members(id),
  viewed_at timestamptz not null default now()
);
create index if not exists qm_cs_views_viewer_ix on public.qm_cs_views (viewer_id, viewed_at desc);
create index if not exists qm_cs_views_session_ix on public.qm_cs_views (session_id, viewed_at desc);
alter table public.qm_cs_views enable row level security;

create or replace function public.qm_cs_role_label(p_staff uuid) returns text language sql stable security definer set search_path = '' as $f$
  select case
    when exists (select 1 from public.qm_staff_roles q where q.staff_id = p_staff and q.role = 'counselor') then 'الموجه الطلابي'
    when exists (select 1 from public.qm_staff_roles q where q.staff_id = p_staff and q.role = 'agent') then 'وكيل شؤون الطلاب'
    when exists (select 1 from public.staff_roles r where r.staff_id = p_staff and r.role_code = 'principal' and r.ended_on is null) then 'مدير المدرسة'
    when exists (select 1 from public.staff_roles r where r.staff_id = p_staff and r.role_code = 'core_admin' and r.ended_on is null) then 'مدير النواة الرقمية'
  end $f$;

-- فتح التفاصيل يسجّل مشاهدة (دون تكرار خلال 10 دقائق لنفس الشخص والجلسة)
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
    'follow_up_date', r.follow_up_date, 'outcome', r.outcome, 'counselor', r.counselor, 'can_edit', public.qm_cs_can(),
    'students', coalesce((select jsonb_agg(jsonb_build_object('id', st.id, 'name', st.full_name, 'grade', e.grade, 'section', e.section) order by st.full_name)
      from public.qm_cs_students cs join public.students st on st.id = cs.student_id
      left join lateral (select * from public.qm_enrolled() q where q.student_id = st.id limit 1) e on true where cs.session_id = r.id), '[]'::jsonb));
end $f$;

-- سجل المشاهدة: من شاهد أي جلسة ومتى. التصفية بشخص أو بجلسة.
create or replace function public.qm_cs_views_list(p_viewer uuid default null, p_session uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $f$
begin
  if not public.qm_cs_can_read() then raise exception 'forbidden'; end if;
  return jsonb_build_object(
    'viewers', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'role', x.role, 'n', x.n, 'last', x.last) order by x.last desc) from (
      select v.viewer_id as id, p.full_name as name, public.qm_cs_role_label(v.viewer_id) as role, count(*) as n, max(v.viewed_at) as last
      from public.qm_cs_views v join public.staff_members p on p.id = v.viewer_id group by v.viewer_id, p.full_name) x), '[]'::jsonb),
    'rows', coalesce((select jsonb_agg(r order by r.viewed_at desc) from (
      select v.id, v.viewed_at, v.viewer_id, p.full_name as viewer, public.qm_cs_role_label(v.viewer_id) as role, s.id as session_id, s.no, s.kind, s.session_date,
        (select string_agg(st.full_name, '، ' order by st.full_name) from public.qm_cs_students cs join public.students st on st.id = cs.student_id where cs.session_id = s.id) as students
      from public.qm_cs_views v join public.staff_members p on p.id = v.viewer_id join public.qm_cs_sessions s on s.id = v.session_id
      where (p_viewer is null or v.viewer_id = p_viewer) and (p_session is null or v.session_id = p_session)
      order by v.viewed_at desc limit 300) r), '[]'::jsonb));
end $f$;

revoke all on function public.qm_cs_role_label(uuid), public.qm_cs_views_list(uuid, uuid) from public, anon;
grant execute on function public.qm_cs_role_label(uuid), public.qm_cs_views_list(uuid, uuid) to authenticated;
