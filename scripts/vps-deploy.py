import os
import paramiko
import sys

VPS_HOST = "152.228.227.85"
VPS_PORT = 20057
VPS_USER = "root"
VPS_PASS = os.environ["RIFTLYNX_VPS_PASSWORD"]

def get_ssh_client():
    client = paramiko.SSHClient()
    client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    print(f"Connecting to {VPS_HOST}:{VPS_PORT} as {VPS_USER}...")
    client.connect(VPS_HOST, port=VPS_PORT, username=VPS_USER, password=VPS_PASS, timeout=15)
    print("Connected successfully!")
    return client

def run_remote_command(client, command):
    print(f"\n--- Running: {command} ---")
    stdin, stdout, stderr = client.exec_command(command, get_pty=True)
    out = stdout.read().decode("utf-8", errors="replace")
    err = stderr.read().decode("utf-8", errors="replace")
    if out:
        print(out)
    if err:
        print("STDERR:", err)
    exit_status = stdout.channel.recv_exit_status()
    print(f"Exit code: {exit_status}")
    return exit_status, out

if __name__ == "__main__":
    try:
        ssh = get_ssh_client()
        run_remote_command(ssh, "uname -a && node -v && npm -v && pm2 -v && free -m && df -h /")
        ssh.close()
    except Exception as e:
        print(f"Connection error: {e}", file=sys.stderr)
        sys.exit(1)
