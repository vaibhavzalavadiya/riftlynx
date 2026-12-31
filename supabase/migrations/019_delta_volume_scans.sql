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
