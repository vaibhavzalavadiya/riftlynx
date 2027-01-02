# Riftlynx hybrid collection

Cloudflare serves the terminal. The VPS web process handles ingestion on 127.0.0.1:3000. The VPS
runs a single short Node process every five minutes. Supabase stores results.
The VPS timer and Cloudflare Cron are alternatives. Enable only one. The old
PM2 runner invokes AI jobs and is unsuitable for this market-only setup.

Before enabling, rotate exposed credentials, verify a separate SSH key session,
review the service listening on TCP 8002 and check the provider firewall.
Verify that the Cloudflare Worker has its runtime secrets, both events routes
works, and ingestion rejects unauthenticated calls. Check the installed Node
path and systemd support on the host. The service assumes /usr/bin/node.

Install only scripts/vps-collector.mjs and cloudflare/collector.mjs under
/opt/riftlynx with these relative paths preserved. Use root-owned code readable
by the dynamic service user. Supply only the matching CRON_SECRET in
/etc/riftlynx/collector.env (root-owned, mode 0600). Never copy .env.local.
Keep RESEARCH_TABLES_READY unset until migrations 017–019 have been applied
and the two research endpoints have been tested against VPS resource limits.

Place both unit files under /etc/systemd/system. Verify with systemd-analyze
verify before reloading systemd. Test a single service run, check its journal
and database freshness, then enable the timer. Check memory, execution time
and missed cycles before increasing collection. No inbound VPS port is required.
Stopping and disabling the timer prevents new cycles.
