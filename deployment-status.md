# VPS Deployment Status & Next Steps

## Current State
- The VPS (`152.228.227.85`) is running `pm2`, but currently only the `algo-backend` process is online. 
- The `Riftlynx` project (web dashboard & worker) is **not** running on the VPS yet.

## The Problem
We attempted to deploy `Riftlynx` using the `scripts\deploy_vps_stream.py` script. The script successfully uploaded the files and installed dependencies, but it got permanently stuck and **crashed the VPS** during the `next build` step.

This happened because the VPS has very limited memory (~1GB RAM). Building a Next.js application from source is extremely memory-intensive. When the VPS attempted to compile it, it ran out of memory, started thrashing, and dropped all SSH connections.

*(Note: You may need to forcefully reboot your VPS from your hosting provider's dashboard if it remains unresponsive.)*

## Next Steps for the AI Assistant
In a new chat, the AI needs to modify the deployment script to completely bypass building on the server.

**Task:** Refactor `scripts\deploy_vps_stream.py` to:
1. Run `npm run build` **locally** on the user's Windows machine *before* creating the archive.
2. Remove `.next` from the `exclude_dirs` list so that the pre-built `.next` production folder is included inside `riftlynx-deploy.tar.gz`.
3. Remove the `npm run build` command from the remote VPS execution steps.

This ensures the VPS only has to start and run the application using PM2, which uses significantly less memory and will prevent the server from crashing.
