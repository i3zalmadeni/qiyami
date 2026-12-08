-- 0226: رصد الحالات الصحية بجدول: المرض والدرجة والتقرير وتاريخه فقط
alter table public.qm_health_records add column if not exists report_date date;

-- قائمة الفصل للرصد بالجدول: كل حالة فعّالة بمعرّفها ومرضها ودرجتها وتقريرها
create or replace function public.qm_health_section(p_section uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $f$
begin
  if not public.qm_health_can_manage() then raise exception 'forbidden'; end if;
  return coalesce((select jsonb_agg(x order by x.name) from (
    select e.student_id as id, e.name, e.grade, e.section,
      coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'condition_id', r.condition_id, 'condition', coalesce(c.name_ar, r.other_name), 'severity', r.severity,
          'attachments', to_jsonb(r.attachments), 'report_date', r.report_date) order by r.created_at)
        from public.qm_health_records r left join public.qm_health_conditions c on c.id = r.condition_id
        where r.student_id = e.student_id and r.status = 'active'), '[]'::jsonb) as records
    from public.qm_enrolled() e where e.section_id = p_section) x), '[]'::jsonb);
end $f$;

-- حفظ سطر من الجدول: لا يمسّ إرشادات التعامل ولا الملاحظات الخاصة. تاريخ التقرير مطلوب عند وجود مرفق.
create or replace function public.qm_health_save_row(p_record uuid, p_student uuid, p_condition uuid, p_severity text, p_attachments text[], p_report_date date)
returns uuid language plpgsql security definer set search_path = '' as $f$
declare me uuid := public.qm_me(); rid uuid; att text[]; v_date date;
begin
  if not public.qm_health_can_manage() then raise exception 'forbidden'; end if;
  if p_severity is null or p_severity not in ('mild', 'moderate', 'severe') then raise exception 'type_invalid'; end if;
  if p_condition is null or not exists (select 1 from public.qm_health_conditions where id = p_condition) then raise exception 'type_invalid'; end if;
  if not exists (select 1 from public.qm_enrolled() where student_id = p_student) then raise exception 'student_not_enrolled'; end if;
  select coalesce(array_agg(a), '{}') into att from unnest(coalesce(p_attachments, '{}')) a where a ~ '^[0-9a-fA-F-]{36}/[A-Za-z0-9._-]{1,120}$';
  if coalesce(array_length(att, 1), 0) > 5 then raise exception 'attachments_limit'; end if;
  v_date := case when coalesce(array_length(att, 1), 0) > 0 then p_report_date end;
  if coalesce(array_length(att, 1), 0) > 0 and v_date is null then raise exception 'report_date_required'; end if;
  if v_date > (now() at time zone 'Asia/Riyadh')::date then raise exception 'report_date_future'; end if;
  begin
    if p_record is null then
      insert into public.qm_health_records (student_id, condition_id, severity, attachments, report_date, recorded_by, updated_by)
      values (p_student, p_condition, p_severity, att, v_date, me, me) returning id into rid;
    else
      update public.qm_health_records set condition_id = p_condition, other_name = null, severity = p_severity, attachments = att, report_date = v_date, updated_by = me, updated_at = now()
      where id = p_record and student_id = p_student and status = 'active' returning id into rid;
      if rid is null then raise exception 'not_found'; end if;
    end if;
  exception when unique_violation then raise exception 'health_dup'; end;
  perform public.qm_audit(case when p_record is null then 'health_add' else 'health_update' end, 'qm_health_records', rid, null, jsonb_build_object('student_id', p_student, 'severity', p_severity));
  return rid;
end $f$;

-- التفاصيل: تاريخ التقرير للموجه ومدير النواة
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
        || case when mg then jsonb_build_object('other_name', r.other_name, 'private_note', r.private_note, 'attachments', to_jsonb(r.attachments), 'report_date', r.report_date,
            'recorded_by', (select full_name from public.staff_members where id = r.recorded_by)) else '{}'::jsonb end
        order by r.status, r.created_at)
      from public.qm_health_records r left join public.qm_health_conditions c on c.id = r.condition_id
      where r.student_id = p_student and (mg or r.status = 'active')), '[]'::jsonb));
end $f$;

revoke all on function public.qm_health_save_row(uuid, uuid, uuid, text, text[], date) from public, anon;
grant execute on function public.qm_health_save_row(uuid, uuid, uuid, text, text[], date) to authenticated;
