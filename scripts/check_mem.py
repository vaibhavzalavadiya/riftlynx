import os
import paramiko
import sys

VPS_HOST = "152.228.227.85"
VPS_PORT = 20057
VPS_USER = "root"
VPS_PASS = os.environ["RIFTLYNX_VPS_PASSWORD"]

sys.stdout.reconfigure(encoding="utf-8", errors="replace")

ssh = paramiko.SSHClient()
ssh.set_missing_host_key_policy(paramiko.AutoAddPolicy())
ssh.connect(VPS_HOST, port=VPS_PORT, username=VPS_USER, password=VPS_PASS, timeout=25)

print("\n--- MEMORY ---")
stdin, stdout, stderr = ssh.exec_command("free -m")
print(stdout.read().decode())

print("\n--- PROCESSES ---")
stdin, stdout, stderr = ssh.exec_command("ps aux --sort=-%mem | head -n 15")
print(stdout.read().decode())

ssh.close()
