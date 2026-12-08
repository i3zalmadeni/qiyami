-- 0225: رصد الحالات الصحية للمتعلمين (الموجه الطلابي يرصد، وكل منسوب فعّال يطّلع للعناية والمتابعة)
-- المتعلمون والفصول من النواة (qm_enrolled)، ولا تُنسخ سجلاتهم. الجداول مغلقة بـ RLS والكتابة والقراءة عبر الدوال فقط.
-- ما يراه كل منسوب: الاسم والصف والحالة ودرجتها وإرشادات التعامل. ما يختص بالموجه ومدير النواة: الملاحظات الخاصة وتقارير المرفقات.

create table if not exists public.qm_health_conditions (
  id uuid primary key default gen_random_uuid(),
  name_ar text not null unique,
  is_active boolean not null default true,
  sort_order int not null default 100
);

create table if not exists public.qm_health_records (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  condition_id uuid references public.qm_health_conditions(id),
  other_name text,
  severity text not null default 'mild' check (severity in ('mild', 'moderate', 'severe')),
  care_note text,
  private_note text,
  attachments text[] not null default '{}',
  status text not null default 'active' check (status in ('active', 'resolved')),
  recorded_by uuid references public.staff_members(id),
  updated_by uuid references public.staff_members(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint qm_health_named check (condition_id is not null or nullif(btrim(coalesce(other_name, '')), '') is not null)
);
create unique index if not exists qm_health_active_uq on public.qm_health_records (student_id, condition_id) where status = 'active' and condition_id is not null;
create index if not exists qm_health_student_ix on public.qm_health_records (student_id);
alter table public.qm_health_conditions enable row level security;
alter table public.qm_health_records enable row level security;

insert into public.qm_health_conditions (name_ar, sort_order) values
  ('السكري', 10), ('الربو', 20), ('الصرع', 30), ('فقر الدم', 40), ('الأنيميا المنجلية والثلاسيميا', 50),
  ('حساسية غذائية', 60), ('حساسية صدرية وموسمية', 70), ('أمراض القلب', 80), ('أمراض الكلى', 90),
  ('أمراض الجهاز الهضمي', 100), ('ضعف البصر', 110), ('ضعف السمع', 120), ('إعاقة حركية', 130)
on conflict (name_ar) do nothing;

-- من يرصد: الموجه الطلابي ومدير النواة
create or replace function public.qm_health_can_manage() returns boolean
language sql stable security definer set search_path = '' as $f$
  select public.qm_me() is not null and (public.qm_has('counselor') or public.qm_is_admin()) $f$;

create or replace function public.qm_health_conditions_list()
returns jsonb language plpgsql stable security definer set search_path = '' as $f$
begin
  if public.qm_me() is null then raise exception 'not_staff'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name_ar', c.name_ar) order by c.sort_order, c.name_ar)
    from public.qm_health_conditions c where c.is_active), '[]'::jsonb);
end $f$;

create or replace function public.qm_health_add_condition(p_name text)
returns uuid language plpgsql security definer set search_path = '' as $f$
declare v_id uuid; v_name text := btrim(coalesce(p_name, ''));
begin
  if not public.qm_health_can_manage() then raise exception 'forbidden'; end if;
  if v_name = '' or char_length(v_name) > 80 then raise exception 'note_required'; end if;
  insert into public.qm_health_conditions (name_ar, sort_order) values (v_name, 200)
  on conflict (name_ar) do update set is_active = true returning id into v_id;
  perform public.qm_audit('health_condition_add', 'qm_health_conditions', v_id, null, jsonb_build_object('name', v_name));
  return v_id;
end $f$;

-- قائمة فصل للرصد: متعلمو الفصل وحالاتهم الفعّالة (للموجه ومدير النواة فقط)
create or replace function public.qm_health_section(p_section uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $f$
begin
  if not public.qm_health_can_manage() then raise exception 'forbidden'; end if;
  return coalesce((select jsonb_agg(x order by x.name) from (
    select e.student_id as id, e.name, e.grade, e.section,
      coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'condition', coalesce(c.name_ar, r.other_name), 'severity', r.severity) order by r.created_at)
        from public.qm_health_records r left join public.qm_health_conditions c on c.id = r.condition_id
        where r.student_id = e.student_id and r.status = 'active'), '[]'::jsonb) as records
    from public.qm_enrolled() e where e.section_id = p_section) x), '[]'::jsonb);
end $f$;

-- حفظ حالة (جديدة إن كان p_record فارغاً، وإلا تعديل). المرفقات هي القائمة الكاملة بعد التعديل.
create or replace function public.qm_health_save(p_record uuid, p_student uuid, p_condition uuid, p_other text, p_severity text, p_care text, p_private text, p_attachments text[] default '{}')
returns uuid language plpgsql security definer set search_path = '' as $f$
declare me uuid := public.qm_me(); rid uuid; att text[]; v_other text := nullif(btrim(coalesce(p_other, '')), '');
begin
  if not public.qm_health_can_manage() then raise exception 'forbidden'; end if;
  if p_severity is null or p_severity not in ('mild', 'moderate', 'severe') then raise exception 'type_invalid'; end if;
  if p_condition is null and v_other is null then raise exception 'note_required'; end if;
  if p_condition is not null and not exists (select 1 from public.qm_health_conditions where id = p_condition) then raise exception 'type_invalid'; end if;
  if char_length(coalesce(p_care, '')) > 1000 or char_length(coalesce(p_private, '')) > 2000 or char_length(coalesce(v_other, '')) > 80 then raise exception 'text_too_long'; end if;
  if not exists (select 1 from public.qm_enrolled() where student_id = p_student) then raise exception 'student_not_enrolled'; end if;
  select coalesce(array_agg(a), '{}') into att from unnest(coalesce(p_attachments, '{}')) a where a ~ '^[0-9a-fA-F-]{36}/[A-Za-z0-9._-]{1,120}$';
  if coalesce(array_length(att, 1), 0) > 5 then raise exception 'attachments_limit'; end if;
  if p_record is null then
    begin
      insert into public.qm_health_records (student_id, condition_id, other_name, severity, care_note, private_note, attachments, recorded_by, updated_by)
      values (p_student, p_condition, case when p_condition is null then v_other end, p_severity, nullif(btrim(coalesce(p_care, '')), ''), nullif(btrim(coalesce(p_private, '')), ''), att, me, me)
      returning id into rid;
    exception when unique_violation then raise exception 'health_dup'; end;
  else
    begin
      update public.qm_health_records set condition_id = p_condition, other_name = case when p_condition is null then v_other end, severity = p_severity,
        care_note = nullif(btrim(coalesce(p_care, '')), ''), private_note = nullif(btrim(coalesce(p_private, '')), ''), attachments = att, updated_by = me, updated_at = now()
      where id = p_record and student_id = p_student returning id into rid;
    exception when unique_violation then raise exception 'health_dup'; end;
    if rid is null then raise exception 'not_found'; end if;
  end if;
  perform public.qm_audit(case when p_record is null then 'health_add' else 'health_update' end, 'qm_health_records', rid, null, jsonb_build_object('student_id', p_student, 'severity', p_severity));
  return rid;
end $f$;

-- إنهاء الحالة (زوال الحاجة للمتابعة) أو إعادة تفعيلها؛ لا حذف
create or replace function public.qm_health_set_status(p_record uuid, p_status text)
returns void language plpgsql security definer set search_path = '' as $f$
declare v_n int;
begin
  if not public.qm_health_can_manage() then raise exception 'forbidden'; end if;
  if p_status not in ('active', 'resolved') then raise exception 'type_invalid'; end if;
  begin
    update public.qm_health_records set status = p_status, updated_by = public.qm_me(), updated_at = now() where id = p_record;
    get diagnostics v_n = row_count;
  exception when unique_violation then raise exception 'health_dup'; end;
  if v_n = 0 then raise exception 'not_found'; end if;
  perform public.qm_audit('health_' || p_status, 'qm_health_records', p_record, null, null);
end $f$;

-- البوابة: لكل منسوب فعّال. بحث باسم المتعلم أو تصفية بالمرض، دون الملاحظات الخاصة والمرفقات.
create or replace function public.qm_health_portal(p_q text default null, p_condition uuid default null, p_grade text default null, p_section uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $f$
declare k text := nullif(btrim(coalesce(p_q, '')), ''); out jsonb;
begin
  if public.qm_me() is null then raise exception 'not_staff'; end if;
  with en as (select * from public.qm_enrolled()),
  rec as (select r.id, r.student_id, r.condition_id, coalesce(c.name_ar, r.other_name) as cname, r.severity, r.care_note,
      e.name, e.grade, e.grade_code, e.section, e.section_id,
      case r.severity when 'severe' then 0 when 'moderate' then 1 else 2 end as sev
    from public.qm_health_records r join en e on e.student_id = r.student_id
    left join public.qm_health_conditions c on c.id = r.condition_id where r.status = 'active'),
  flt as (select * from rec where (k is null or position(lower(k) in lower(name)) > 0) and (p_condition is null or condition_id = p_condition)
      and (p_grade is null or grade_code = p_grade) and (p_section is null or section_id = p_section))
  select jsonb_build_object(
    'conditions', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name_ar, 'n', (select count(distinct student_id) from rec where condition_id = c.id)) order by c.sort_order, c.name_ar)
        from public.qm_health_conditions c where c.is_active or exists (select 1 from rec where condition_id = c.id)), '[]'::jsonb),
    'total', (select count(distinct student_id) from rec),
    'shown', (select count(distinct student_id) from flt),
    'students', coalesce((select jsonb_agg(s order by s.name) from (
      select f.student_id as id, f.name, f.grade, f.section, min(f.sev) as sev,
        jsonb_agg(jsonb_build_object('id', f.id, 'condition', f.cname, 'severity', f.severity, 'care', f.care_note) order by f.sev, f.cname) as records
      from flt f group by f.student_id, f.name, f.grade, f.section order by f.name limit 400) s), '[]'::jsonb)
  ) into out;
  return out;
end $f$;

-- تفاصيل متعلم: كل منسوب يرى الحالات الفعّالة وإرشادات التعامل؛ والموجه ومدير النواة يرون الملاحظات الخاصة والمرفقات والمنتهية
create or replace function public.qm_health_detail(p_student uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $f$
declare mg boolean; en record;
begin
  if public.qm_me() is null then raise exception 'not_staff'; end if;
  mg := public.qm_health_can_manage();
  select * into en from public.qm_enrolled() where student_id = p_student limit 1;
  if not found then raise exception 'not_found'; end if;
  return jsonb_build_object(
    'student', jsonb_build_object('id', en.student_id, 'name', en.name, 'grade', en.grade, 'section', en.section),
    'can_manage', mg,
    'records', coalesce((select jsonb_agg(
        jsonb_build_object('id', r.id, 'condition_id', r.condition_id, 'condition', coalesce(c.name_ar, r.other_name), 'severity', r.severity, 'care', r.care_note, 'status', r.status, 'updated_at', r.updated_at)
        || case when mg then jsonb_build_object('other_name', r.other_name, 'private_note', r.private_note, 'attachments', to_jsonb(r.attachments),
            'recorded_by', (select full_name from public.staff_members where id = r.recorded_by)) else '{}'::jsonb end
        order by r.status, r.created_at)
      from public.qm_health_records r left join public.qm_health_conditions c on c.id = r.condition_id
      where r.student_id = p_student and (mg or r.status = 'active')), '[]'::jsonb));
end $f$;

revoke all on function public.qm_health_can_manage(), public.qm_health_conditions_list(), public.qm_health_add_condition(text), public.qm_health_section(uuid),
  public.qm_health_save(uuid, uuid, uuid, text, text, text, text, text[]), public.qm_health_set_status(uuid, text),
  public.qm_health_portal(text, uuid, text, uuid), public.qm_health_detail(uuid) from public, anon;
grant execute on function public.qm_health_can_manage(), public.qm_health_conditions_list(), public.qm_health_add_condition(text), public.qm_health_section(uuid),
  public.qm_health_save(uuid, uuid, uuid, text, text, text, text, text[]), public.qm_health_set_status(uuid, text),
  public.qm_health_portal(text, uuid, text, uuid), public.qm_health_detail(uuid) to authenticated;
