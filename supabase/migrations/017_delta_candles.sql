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
