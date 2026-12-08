-- 0230: صلاحية «إضافة جلسات إرشاد» تُمنح من صفحة الصلاحيات. الموجه الطلابي ومدير النواة الرقمية يملكانها دائماً.
alter table public.qm_staff_roles drop constraint if exists qm_staff_roles_role_check;
alter table public.qm_staff_roles add constraint qm_staff_roles_role_check
  check (role in ('agent', 'counselor', 'reinforce', 'behavior', 'reports', 'portal_admin', 'all_sections', 'cs_add'));

create or replace function public.qm_set_role(p_staff uuid, p_role text, p_on boolean)
returns void language plpgsql security definer set search_path = '' as $f$
begin
  if not public.qm_is_admin() then raise exception 'forbidden'; end if;
  if p_role not in ('agent', 'counselor', 'reinforce', 'behavior', 'reports', 'portal_admin', 'all_sections', 'cs_add') then raise exception 'forbidden'; end if;
  if p_role = 'portal_admin' and not public.qm_is_core_admin() then raise exception 'forbidden'; end if;
  if p_on then insert into public.qm_staff_roles (staff_id, role, granted_by) values (p_staff, p_role, public.qm_me()) on conflict do nothing;
  else delete from public.qm_staff_roles where staff_id = p_staff and role = p_role; end if;
  perform public.qm_audit(case when p_on then 'grant_role' else 'revoke_role' end, 'qm_staff_roles', p_staff, null, jsonb_build_object('role', p_role));
end $f$;

-- من يضيف الجلسات ويعدّلها: الموجه الطلابي، ومن مُنح الصلاحية، ومدير النواة الرقمية
create or replace function public.qm_cs_can() returns boolean language sql stable security definer set search_path = '' as $f$
  select public.qm_me() is not null and (public.qm_has('counselor') or public.qm_has('cs_add') or coalesce(public.qm_is_core_admin(), false)) $f$;

create or replace function public.qm_cs_can_read() returns boolean language sql stable security definer set search_path = '' as $f$
  select public.qm_me() is not null and (public.qm_cs_can() or public.qm_has('agent') or public.qm_is_admin()) $f$;

create or replace function public.qm_whoami()
returns jsonb language sql stable security definer set search_path = '' as $f$
  select case when public.qm_me() is null then null else jsonb_build_object(
    'staff_id', public.qm_me(),
    'name', (select full_name from public.staff_members where id = public.qm_me()),
    'job_title', (select job_title from public.staff_members where id = public.qm_me()),
    'specialty', (select specialty from public.staff_members where id = public.qm_me()),
    'is_admin', public.qm_is_admin(), 'is_agent', public.qm_has('agent'), 'is_counselor', public.qm_has('counselor'),
    'can_cs', public.qm_cs_can()) end $f$;
