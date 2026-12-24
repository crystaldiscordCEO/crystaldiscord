-- CrystalTok 0.4.3: optional public permalink for the official-page viewing mode.
-- No private TikTok state, account credentials or existing room data is removed.
begin;
alter table public.ct_rooms add column if not exists video_path text not null default '';
do $$ begin
  if not exists (select 1 from pg_constraint where conrelid='public.ct_rooms'::regclass and conname='ct_public_video_path') then
    alter table public.ct_rooms add constraint ct_public_video_path check (
      video_path='' or (video_path ~ '^/@[A-Za-z0-9._]{1,24}/video/[0-9]{17,22}$' and split_part(video_path,'/',4)=video_id)
    );
  end if;
end $$;

create or replace function public.ct_snapshot(p_token uuid)
returns jsonb language sql security invoker set search_path = pg_catalog as $$
 select jsonb_build_object(
   'code',r.code,'host',m.is_host,'video_id',r.video_id,'video_path',r.video_path,'paused',r.paused,
   'position_ms',least(86400000,r.position_ms+case when r.paused or r.video_id='' then 0 else greatest(0,(extract(epoch from (clock_timestamp()-r.updated_at))*1000)::bigint) end),
   'revision',r.revision,
   'members',coalesce((select jsonb_agg(jsonb_build_object('name',g.name,'host',g.is_host) order by g.is_host desc,g.joined_at)
      from public.ct_members g where g.room_id=r.id and g.last_seen>now()-interval '65 seconds'),'[]'::jsonb)
 )
 from public.ct_members m join public.ct_rooms r on r.id=m.room_id
 where m.token=p_token and m.last_seen>now()-interval '65 seconds'
   and r.expires_at>now() and r.host_seen>now()-interval '65 seconds'
$$;
revoke all on function public.ct_snapshot(uuid) from public,anon,authenticated;

create or replace function public.ct_room_publish_v2(p_token uuid,p_video text,p_position_ms bigint,p_paused boolean,p_path text)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare m public.ct_members%rowtype;
begin
 if coalesce(p_video,'') !~ '^[0-9]{17,22}$' or p_position_ms is null or p_position_ms<0 or p_position_ms>86400000 or p_paused is null then raise exception 'INVALID_STATE'; end if;
 if p_path is null or (p_path<>'' and (p_path !~ '^/@[A-Za-z0-9._]{1,24}/video/[0-9]{17,22}$' or split_part(p_path,'/',4)<>p_video)) then raise exception 'INVALID_VIDEO_PATH'; end if;
 select * into m from public.ct_members where token=p_token and is_host and last_seen>now()-interval '65 seconds';
 if not found then raise exception 'HOST_ONLY'; end if;
 update public.ct_rooms set video_id=p_video,video_path=case when p_path<>'' then p_path when video_id=p_video then video_path else '' end,
 position_ms=p_position_ms,paused=p_paused,updated_at=now(),host_seen=now(),revision=revision+1
 where id=m.room_id and expires_at>now() and host_seen>now()-interval '65 seconds';
 if not found then raise exception 'ROOM_CLOSED'; end if;
 update public.ct_members set last_seen=now() where token=p_token;
 return public.ct_snapshot(p_token);
end $$;
revoke all on function public.ct_room_publish_v2(uuid,text,bigint,boolean,text) from public,anon,authenticated;
grant execute on function public.ct_room_publish_v2(uuid,text,bigint,boolean,text) to anon,authenticated;

-- Preserve the published protocol for 0.4.2 clients and prevent stale paths.
create or replace function public.ct_room_publish(p_token uuid,p_video text,p_position_ms bigint,p_paused boolean)
returns jsonb language sql security definer set search_path=pg_catalog as $$
 select public.ct_room_publish_v2(p_token,p_video,p_position_ms,p_paused,'')
$$;
revoke all on function public.ct_room_publish(uuid,text,bigint,boolean) from public,anon,authenticated;
grant execute on function public.ct_room_publish(uuid,text,bigint,boolean) to anon,authenticated;
commit;
