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
