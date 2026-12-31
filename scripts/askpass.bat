@echo off
setlocal EnableDelayedExpansion
if not defined RIFTOWL_VPS_PASSWORD exit /b 1
echo(!RIFTOWL_VPS_PASSWORD!
