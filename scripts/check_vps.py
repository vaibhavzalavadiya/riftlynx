import paramiko
import sys

VPS_HOST = "152.228.227.85"
VPS_PORT = 20057
VPS_USER = "root"
VPS_PASS = "lwjNcR_pUh8USXDI"

sys.stdout.reconfigure(encoding="utf-8", errors="replace")

ssh = paramiko.SSHClient()
ssh.set_missing_host_key_policy(paramiko.AutoAddPolicy())
ssh.connect(VPS_HOST, port=VPS_PORT, username=VPS_USER, password=VPS_PASS, timeout=25)

print("\n--- PM2 STATUS ---")
stdin, stdout, stderr = ssh.exec_command("pm2 status")
print(stdout.read().decode())

print("\n--- PM2 WORKER LOGS ---")
stdin, stdout, stderr = ssh.exec_command("pm2 logs nexbrief-worker --lines 20 --nostream")
print(stdout.read().decode())

ssh.close()