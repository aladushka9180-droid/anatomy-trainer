create function public.set_minuta_referrals_v208(p_organization uuid,p_enabled boolean,p_revision integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_row public.referral_settings_v208%rowtype;begin
 if public.get_minuta_loyalty_program_role_v166(p_organization) is distinct from 'owner' then raise exception using errcode='42501',message='owner_required';end if;
 if p_enabled is null or p_revision is null or p_revision<0 then raise exception using errcode='22023',message='invalid_referral_setting';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_organization::text,20800));
 select * into v_row from public.referral_settings_v208 where organization_id=p_organization for update;
 if found then
  if v_row.enabled=p_enabled and v_row.revision in(p_revision,p_revision+1) then return to_jsonb(v_row);end if;
  if v_row.revision<>p_revision then raise exception using errcode='40001',message='referral_setting_changed';end if;
  update public.referral_settings_v208 set enabled=p_enabled,revision=revision+1,updated_by=auth.uid(),updated_at=now() where organization_id=p_organization returning * into v_row;
 else
  if p_revision<>0 then raise exception using errcode='40001',message='referral_setting_changed';end if;
  insert into public.referral_settings_v208(organization_id,enabled,updated_by) values(p_organization,p_enabled,auth.uid()) returning * into v_row;
 end if;
 return to_jsonb(v_row);
end $$;
create function public.get_minuta_referral_code_v208(p_organization uuid,p_client_account uuid)
returns jsonb language plpgsql security definer set search_path='' as $$declare v_code text;begin
 if coalesce(public.get_minuta_loyalty_program_role_v166(p_organization) not in ('owner','admin'),true) then raise exception using errcode='42501',message='referral_access_denied';end if;
 if not exists(select 1 from public.bookings where organization_id=p_organization and client_account_id=p_client_account) then
  raise exception using errcode='42501',message='referral_client_scope_denied';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_organization::text,20800));
 select code into v_code from public.referral_codes_v208 where organization_id=p_organization and inviter_account_id=p_client_account;
 if v_code is null then
  v_code:=upper(left(replace(gen_random_uuid()::text,'-',''),12));
  insert into public.referral_codes_v208(organization_id,inviter_account_id,code) values(p_organization,p_client_account,v_code);
 end if;
 return jsonb_build_object('organization_id',p_organization,'client_account_id',p_client_account,'code',v_code);
end $$;
create function public.bind_minuta_referral_v208(p_organization uuid,p_client_account uuid,p_code text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_inviter uuid;r public.referrals_v208%rowtype;begin
 if coalesce(public.get_minuta_loyalty_program_role_v166(p_organization) not in ('owner','admin'),true) then raise exception using errcode='42501',message='referral_access_denied';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_organization::text,20800));
 if not coalesce((select enabled from public.referral_settings_v208 where organization_id=p_organization),false) then raise exception using errcode='55000',message='referrals_disabled';end if;
 select inviter_account_id into v_inviter from public.referral_codes_v208 where organization_id=p_organization and code=upper(btrim(p_code));
 if v_inviter is null or v_inviter=p_client_account then raise exception using errcode='22023',message='invalid_referral_code';end if;
 select * into r from public.referrals_v208 where organization_id=p_organization and invited_account_id=p_client_account;
 if found then
  if r.inviter_account_id<>v_inviter then raise exception using errcode='23505',message='referral_already_bound';end if;
  return jsonb_build_object('id',r.id,'recovered',true);
 end if;
 -- An existing relationship survives loss of a future booking (replay above).
 -- A new relationship still requires both clients in this organization.
 if not exists(select 1 from public.bookings where organization_id=p_organization and client_account_id=v_inviter)
  or not exists(select 1 from public.bookings where organization_id=p_organization and client_account_id=p_client_account) then raise exception using errcode='42501',message='referral_client_scope_denied';end if;
 if exists(select 1 from public.bookings b join public.booking_outcomes o on o.booking_id=b.id where b.organization_id=p_organization
   and b.client_account_id=p_client_account and b.status<>'cancelled' and o.visit_status='completed') then
  raise exception using errcode='22023',message='referral_requires_new_client';end if;
 insert into public.referrals_v208(organization_id,inviter_account_id,invited_account_id) values(p_organization,v_inviter,p_client_account) returning * into r;
 return jsonb_build_object('id',r.id,'recovered',false);
end $$;
create function public.get_minuta_referrals_v208(p_organization uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$begin
 if coalesce(public.get_minuta_loyalty_program_role_v166(p_organization) not in ('owner','admin'),true) then raise exception using errcode='42501',message='referral_access_denied';end if;
 return jsonb_build_object('organization_id',p_organization,
 'enabled',coalesce((select enabled from public.referral_settings_v208 where organization_id=p_organization),false),
 'revision',coalesce((select revision from public.referral_settings_v208 where organization_id=p_organization),0),
 'referrals',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'inviter_account_id',r.inviter_account_id,'invited_account_id',r.invited_account_id,
 'credited',exists(select 1 from public.referral_credits_v208 c where c.referral_id=r.id and c.active)) order by r.created_at desc,r.id)
 from public.referrals_v208 r where r.organization_id=p_organization),'[]'::jsonb));
end $$;
revoke all on function public.set_minuta_referrals_v208(uuid,boolean,integer),public.get_minuta_referral_code_v208(uuid,uuid),
 public.bind_minuta_referral_v208(uuid,uuid,text),public.get_minuta_referrals_v208(uuid) from public,anon,authenticated,service_role;
grant execute on function public.set_minuta_referrals_v208(uuid,boolean,integer),public.get_minuta_referral_code_v208(uuid,uuid),
 public.bind_minuta_referral_v208(uuid,uuid,text),public.get_minuta_referrals_v208(uuid) to authenticated;
