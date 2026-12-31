@echo off
setlocal EnableDelayedExpansion
if not defined RIFTLYNX_VPS_PASSWORD exit /b 1
echo(!RIFTLYNX_VPS_PASSWORD!
