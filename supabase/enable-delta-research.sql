-- Run once on the configured project only, if migrations 017 through 019 are all missing.
begin;
create table public.delta_candles (
  symbol text not null,
  resolution text not null check (resolution in ('15m','1h','4h')),
  open_time bigint not null, -- UTC Unix seconds at interval start
  open numeric not null,
  high numeric not null,
  low numeric not null,
  close numeric not null,
  volume numeric not null check (volume >= 0),
  is_closed boolean not null,
  observed_at timestamptz not null,
  primary key (symbol, resolution, open_time),
  check (low > 0 and low <= least(open, close) and high >= greatest(open, close))
);
alter table public.delta_candles enable row level security;
revoke all on public.delta_candles from anon, authenticated;
grant select, insert, update on public.delta_candles to service_role;

-- A delayed poll must never overwrite a newer observation or reopen a bar.
create function public.guard_delta_candle() returns trigger language plpgsql
set search_path = '' as $$
begin
  if old.observed_at > new.observed_at or (old.is_closed and not new.is_closed) then
    return null;
  end if;
  return new;
end;
$$;
create trigger guard_delta_candle before update on public.delta_candles
for each row execute function public.guard_delta_candle();

-- Separate from crypto_snapshots, whose previous values drive news alerts.
create table public.delta_crypto_monitor (
  symbol text primary key,
  tier text not null check (tier in ('core', 'promoted', 'light')),
  observed_at timestamptz not null,
  mark_price numeric,
  turnover_usd numeric,
  volume numeric,
  change_24h numeric
);

create table public.delta_history_pages (
  symbol text not null,
  resolution text not null check (resolution in ('15m','1h','4h')),
  page_start bigint not null check (page_start % 604800 = 0),
  gaps integer not null check (gaps >= 0),
  checked_at timestamptz not null,
  primary key (symbol, resolution, page_start)
);

alter table public.delta_crypto_monitor enable row level security;
alter table public.delta_history_pages enable row level security;
revoke all on public.delta_crypto_monitor, public.delta_history_pages from anon, authenticated;
grant select, insert, update on public.delta_crypto_monitor, public.delta_history_pages to service_role;

create table public.delta_volume_scans (
  symbol text not null,
  spike_open bigint not null check (spike_open % 14400 = 0),
  volume numeric not null check (volume >= 0),
  mean_volume numeric not null check (mean_volume >= 0),
  spike_high numeric not null,
  spike_low numeric not null check (spike_low > 0 and spike_low <= spike_high),
  status text not null check (status in ('quiet','pending','confirmed','expired','incomplete')),
  direction text check (direction in ('up','down')),
  confirmation_close bigint,
  confirmation_price numeric,
  checked_at timestamptz not null,
  primary key (symbol, spike_open),
  check (
    (status = 'confirmed' and direction is not null and confirmation_price is not null
      and confirmation_close is not null and confirmation_close % 900 = 0
      and confirmation_close between spike_open + 15300 and spike_open + 18000
      and ((direction = 'up' and confirmation_price > spike_high)
        or (direction = 'down' and confirmation_price < spike_low)))
    or (status <> 'confirmed' and direction is null and confirmation_price is null
      and confirmation_close is null)
  )
);
create index delta_scan_recent on public.delta_volume_scans (spike_open desc);
create index delta_scan_pending on public.delta_volume_scans (symbol) where status = 'pending';
alter table public.delta_volume_scans enable row level security;
revoke all on public.delta_volume_scans from anon, authenticated;
grant select, insert, update on public.delta_volume_scans to service_role;

-- Late retries cannot reverse a terminal decision.
create function public.guard_volume_scan() returns trigger language plpgsql
set search_path = '' as $$
begin
  if old.status <> 'pending' or new.checked_at < old.checked_at then
    return null;
  end if;
  return new;
end;
$$;
create trigger guard_volume_scan before update on public.delta_volume_scans
for each row execute function public.guard_volume_scan();

commit;
