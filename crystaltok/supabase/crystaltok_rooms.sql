-- CrystalTok 0.3.0 • creates only ct_* objects; existing Crystalfy rooms untouched.
-- Room codes are private invitations. Membership tokens and host privileges are
-- generated server-side; direct access is denied even to signed-in clients.
begin;

create table if not exists public.ct_rooms (
  id uuid primary key default gen_random_uuid(),
  code text unique not null check (code ~ '^[A-F0-9]{12}$'),
  created_at timestamptz not null default now(),
  host_seen timestamptz not null default now(),
  expires_at timestamptz not null default (now()+interval '4 hours'),
  video_id text not null default '' check (video_id = '' or video_id ~ '^[0-9]{17,22}$'),
  position_ms bigint not null default 0 check (position_ms between 0 and 86400000),
  paused boolean not null default true,
  updated_at timestamptz not null default now(),
  revision bigint not null default 0
);
create table if not exists public.ct_members (
  token uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.ct_rooms(id) on delete cascade,
  name text not null check (length(name) between 1 and 24),
  is_host boolean not null default false,
  joined_at timestamptz not null default now(),
  last_seen timestamptz not null default now()
);
create index if not exists ct_members_room on public.ct_members(room_id);
create unique index if not exists ct_one_host on public.ct_members(room_id) where is_host;
alter table public.ct_rooms enable row level security;
alter table public.ct_members enable row level security;
revoke all on public.ct_rooms,public.ct_members from public,anon,authenticated;

create or replace function public.ct_snapshot(p_token uuid)
returns jsonb language sql security invoker set search_path = pg_catalog as $$
 select jsonb_build_object(
   'code',r.code,'host',m.is_host,'video_id',r.video_id,'paused',r.paused,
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

create or replace function public.ct_create_room(p_name text)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare rid uuid; tok uuid; c text; attempt int;
begin
 if length(trim(coalesce(p_name,''))) not between 1 and 24 then raise exception 'INVALID_NAME'; end if;
 perform pg_advisory_xact_lock(739284115);
 delete from public.ct_rooms where expires_at<=now() or host_seen<=now()-interval '65 seconds';
 if (select count(*) from public.ct_rooms)>=300 then raise exception 'ROOM_LIMIT'; end if;
 for attempt in 1..5 loop
   c:=upper(substr(replace(gen_random_uuid()::text,'-',''),1,12));
   insert into public.ct_rooms(code) values(c) on conflict(code) do nothing returning id into rid;
   exit when rid is not null;
 end loop;
 if rid is null then raise exception 'RETRY'; end if;
 insert into public.ct_members(room_id,name,is_host) values(rid,trim(p_name),true) returning token into tok;
 return public.ct_snapshot(tok)||jsonb_build_object('token',tok);
end $$;

create or replace function public.ct_join_room(p_code text,p_name text)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare rid uuid; tok uuid;
begin
 if length(trim(coalesce(p_name,''))) not between 1 and 24 then raise exception 'INVALID_NAME'; end if;
 if coalesce(p_code,'') !~ '^[A-F0-9]{12}$' then raise exception 'INVALID_CODE'; end if;
 select id into rid from public.ct_rooms where code=p_code and expires_at>now() and host_seen>now()-interval '65 seconds' for update;
 if rid is null then raise exception 'ROOM_NOT_FOUND'; end if;
 delete from public.ct_members where room_id=rid and not is_host and last_seen<=now()-interval '65 seconds';
 if (select count(*) from public.ct_members where room_id=rid)>=16 then raise exception 'ROOM_FULL'; end if;
 insert into public.ct_members(room_id,name) values(rid,trim(p_name)) returning token into tok;
 return public.ct_snapshot(tok)||jsonb_build_object('token',tok);
end $$;

create or replace function public.ct_room_state(p_token uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare m public.ct_members%rowtype;
begin
 select * into m from public.ct_members where token=p_token and last_seen>now()-interval '65 seconds';
 if not found or not exists(select 1 from public.ct_rooms where id=m.room_id and expires_at>now() and host_seen>now()-interval '65 seconds') then raise exception 'ROOM_CLOSED'; end if;
 if m.last_seen<now()-interval '8 seconds' then
   update public.ct_members set last_seen=now() where token=p_token;
   if m.is_host then update public.ct_rooms set host_seen=now() where id=m.room_id; end if;
 end if;
 return public.ct_snapshot(p_token);
end $$;

create or replace function public.ct_room_publish(p_token uuid,p_video text,p_position_ms bigint,p_paused boolean)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare m public.ct_members%rowtype;
begin
 if coalesce(p_video,'') !~ '^[0-9]{17,22}$' or p_position_ms is null or p_position_ms<0 or p_position_ms>86400000 or p_paused is null then raise exception 'INVALID_STATE'; end if;
 select * into m from public.ct_members where token=p_token and is_host and last_seen>now()-interval '65 seconds';
 if not found then raise exception 'HOST_ONLY'; end if;
 update public.ct_rooms set video_id=p_video,position_ms=p_position_ms,paused=p_paused,updated_at=now(),host_seen=now(),revision=revision+1
 where id=m.room_id and expires_at>now() and host_seen>now()-interval '65 seconds';
 if not found then raise exception 'ROOM_CLOSED'; end if;
 update public.ct_members set last_seen=now() where token=p_token;
 return public.ct_snapshot(p_token);
end $$;

create or replace function public.ct_leave_room(p_token uuid)
returns boolean language plpgsql security definer set search_path=pg_catalog as $$
declare m public.ct_members%rowtype;
begin
 select * into m from public.ct_members where token=p_token;
 if found then
   if m.is_host then delete from public.ct_rooms where id=m.room_id;
   else delete from public.ct_members where token=p_token; end if;
 end if;
 return true;
end $$;

revoke all on function public.ct_create_room(text),public.ct_join_room(text,text),public.ct_room_state(uuid),public.ct_room_publish(uuid,text,bigint,boolean),public.ct_leave_room(uuid) from public,anon,authenticated;
grant execute on function public.ct_create_room(text),public.ct_join_room(text,text),public.ct_room_state(uuid),public.ct_room_publish(uuid,text,bigint,boolean),public.ct_leave_room(uuid) to anon,authenticated;
commit;
