-- Supabase > SQL Editor mein ye poori file paste karke "Run" dabayein.

create table public.admins (user_id uuid primary key references auth.users(id) on delete cascade);

create table public.posts (
  id uuid primary key default gen_random_uuid(),
  title text not null default '' check (char_length(title) <= 200),
  body text not null default '' check (char_length(body) <= 20000),
  category text not null default '' check (char_length(category) <= 50),
  media jsonb not null default '[]'::jsonb check (jsonb_typeof(media) = 'array'),
  status text not null default 'draft' check (status in ('draft','published')),
  publish_at timestamptz not null default now(),   -- future time = scheduled post
  pinned boolean not null default false,
  deleted_at timestamptz,                          -- set = post Trash mein hai
  like_count int not null default 0,
  view_count int not null default 0,
  created_at timestamptz not null default now()
);

create table public.likes (
  post_id uuid not null references public.posts(id) on delete cascade,
  visitor_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (post_id, visitor_id)
);

create table public.views (
  post_id uuid not null references public.posts(id) on delete cascade,
  visitor_id uuid not null,
  day date not null,
  primary key (post_id, visitor_id, day)
);

create table public.comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  body text not null check (char_length(body) between 1 and 1000),
  approved boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.settings (
  id int primary key default 1 check (id = 1),
  site_name text not null default 'GK Creative',
  logo_url text not null default '',
  about text not null default '',
  contact text not null default '',
  facebook text not null default '',
  youtube text not null default '',
  instagram text not null default ''
);
insert into public.settings (id) values (1);

create table public.rate_events (ip text not null, action text not null, at timestamptz not null default now());
create index on public.rate_events (ip, action, at);

create function public.is_admin() returns boolean
language sql stable security definer set search_path = public as
$$ select exists (select 1 from admins where user_id = auth.uid()) $$;

create function public.is_live(p public.posts) returns boolean
language sql stable as
$$ select p.status = 'published' and p.publish_at <= now() and p.deleted_at is null $$;

-- Row Level Security
alter table public.admins enable row level security;
alter table public.posts enable row level security;
alter table public.likes enable row level security;
alter table public.views enable row level security;
alter table public.comments enable row level security;
alter table public.settings enable row level security;
alter table public.rate_events enable row level security;

create policy "own admin row" on public.admins for select using (user_id = auth.uid());
create policy "public reads live posts" on public.posts for select using (public.is_live(posts));
create policy "admin posts" on public.posts for all using (public.is_admin()) with check (public.is_admin());
create policy "admin likes" on public.likes for select using (public.is_admin());
create policy "admin views" on public.views for select using (public.is_admin());
create policy "public reads approved comments" on public.comments for select
  using (approved and exists (select 1 from public.posts p where p.id = post_id and public.is_live(p)));
create policy "admin comments" on public.comments for all using (public.is_admin()) with check (public.is_admin());
create policy "public reads settings" on public.settings for select using (true);
create policy "admin settings" on public.settings for update using (public.is_admin()) with check (public.is_admin());

-- Like count khud update hota hai
create function public.sync_like_count() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    update posts set like_count = like_count + 1 where id = new.post_id;
  else
    update posts set like_count = greatest(like_count - 1, 0) where id = old.post_id;
  end if;
  return null;
end $$;
create trigger likes_count after insert or delete on public.likes
  for each row execute function public.sync_like_count();

-- Spam rokne ke liye har IP ki limit
create function public.check_rate(p_action text, p_max int, p_window interval) returns void
language plpgsql security definer set search_path = public as $$
declare h json; v_ip text;
begin
  h := nullif(current_setting('request.headers', true), '')::json;
  v_ip := md5(coalesce(h->>'cf-connecting-ip', split_part(h->>'x-forwarded-for', ',', 1), 'unknown'));
  delete from rate_events where at < now() - interval '1 day';
  if (select count(*) from rate_events where ip = v_ip and action = p_action and at > now() - p_window) >= p_max then
    raise exception 'Too many requests. Please try again later.';
  end if;
  insert into rate_events (ip, action) values (v_ip, p_action);
end $$;

create function public.assert_live(p_post uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from posts p where p.id = p_post and is_live(p)) then
    raise exception 'Post not found';
  end if;
end $$;

create function public.toggle_like(p_post uuid, p_visitor uuid) returns json
language plpgsql security definer set search_path = public as $$
declare v_liked boolean;
begin
  perform assert_live(p_post);
  perform check_rate('like', 30, interval '1 minute');
  delete from likes where post_id = p_post and visitor_id = p_visitor;
  if found then v_liked := false;
  else
    insert into likes (post_id, visitor_id) values (p_post, p_visitor) on conflict do nothing;
    v_liked := true;
  end if;
  return json_build_object('liked', v_liked, 'count', (select like_count from posts where id = p_post));
end $$;

create function public.my_likes(p_visitor uuid) returns setof uuid
language sql stable security definer set search_path = public as
$$ select post_id from likes where visitor_id = p_visitor $$;

create function public.add_view(p_post uuid, p_visitor uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform assert_live(p_post);
  perform check_rate('view', 120, interval '1 minute');
  insert into views values (p_post, p_visitor, (now() at time zone 'Asia/Karachi')::date) on conflict do nothing;
  if found then update posts set view_count = view_count + 1 where id = p_post; end if;
end $$;

create function public.add_comment(p_post uuid, p_name text, p_body text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform assert_live(p_post);
  perform check_rate('comment', 3, interval '10 minutes');
  insert into comments (post_id, name, body) values (p_post, trim(p_name), trim(p_body));
end $$;

create function public.daily_stats(p_days int) returns table (day date, likes bigint, views bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Not allowed'; end if;
  return query
  select d::date,
    (select count(*) from likes l where (l.created_at at time zone 'Asia/Karachi')::date = d::date),
    (select count(*) from views v where v.day = d::date)
  from generate_series((now() at time zone 'Asia/Karachi')::date - (p_days - 1),
                       (now() at time zone 'Asia/Karachi')::date, interval '1 day') d;
end $$;

-- Andar ke functions bahar se call na hon
revoke execute on function public.check_rate(text,int,interval) from public, anon, authenticated;
revoke execute on function public.assert_live(uuid) from public, anon, authenticated;

-- Website ko tables tak access (asal hifazat neeche Row Level Security karti hai)
grant usage on schema public to anon, authenticated;
grant select on public.posts, public.comments, public.settings to anon, authenticated;
grant insert, update, delete on public.posts, public.comments to authenticated;
grant update on public.settings to authenticated;
grant select on public.admins, public.likes, public.views to authenticated;
grant execute on function public.is_admin(), public.is_live(public.posts), public.toggle_like(uuid,uuid), public.my_likes(uuid),
  public.add_view(uuid,uuid), public.add_comment(uuid,text,text), public.daily_stats(int) to anon, authenticated;

-- Live like count
alter publication supabase_realtime add table public.posts;

-- Photos aur videos ka storage (har file 50 MB tak)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media', 'media', true, 52428800,
  array['image/jpeg','image/png','image/webp','image/gif','video/mp4','video/webm']);

create policy "admin media" on storage.objects for all
  using (bucket_id = 'media' and public.is_admin())
  with check (bucket_id = 'media' and public.is_admin());
