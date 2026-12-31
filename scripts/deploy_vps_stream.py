import os
import sys
import time
import tarfile
import paramiko
import subprocess

# Ensure UTF-8 output on Windows
if sys.platform == "win32":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

VPS_HOST = "152.228.227.85"
VPS_PORT = 20057
VPS_USER = "root"
VPS_PASS = os.environ["RIFTLYNX_VPS_PASSWORD"]
REMOTE_DIR = "/root/riftlynx"
LOCAL_DIR = r"C:\Projects\riftlynx"
TAR_PATH = os.path.join(LOCAL_DIR, "riftlynx-deploy.tar.gz")

def get_ssh():
    ssh = paramiko.SSHClient()
    ssh.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    print(f"[SSH] Connecting to {VPS_HOST}:{VPS_PORT}...", flush=True)
    ssh.connect(VPS_HOST, port=VPS_PORT, username=VPS_USER, password=VPS_PASS, timeout=25)
    print("[SSH] Connected successfully!", flush=True)
    return ssh

def stream_command(ssh, cmd):
    print(f"\n>> [REMOTE] {cmd}", flush=True)
    stdin, stdout, stderr = ssh.exec_command(cmd)
    
    while not stdout.channel.exit_status_ready():
        while stdout.channel.recv_ready():
            chunk = stdout.channel.recv(1024).decode("utf-8", errors="replace")
            print(chunk, end="", flush=True)
        while stderr.channel.recv_stderr_ready():
            chunk = stderr.channel.recv_stderr(1024).decode("utf-8", errors="replace")
            print(chunk, end="", file=sys.stderr, flush=True)
        time.sleep(0.2)
        
    # Flush remaining
    remaining_out = stdout.read().decode("utf-8", errors="replace")
    if remaining_out:
        print(remaining_out, end="", flush=True)
    remaining_err = stderr.read().decode("utf-8", errors="replace")
    if remaining_err:
        print(remaining_err, end="", file=sys.stderr, flush=True)
        
    code = stdout.channel.recv_exit_status()
    print(f"\n[Exit Code: {code}]", flush=True)
    return code

def create_archive():
    print("\n[1/5] Packaging local project...", flush=True)
    if os.path.exists(TAR_PATH):
        os.remove(TAR_PATH)

    exclude_dirs = {"node_modules", ".git"}

    def filter_func(tarinfo):
        parts = tarinfo.name.replace("\\", "/").split("/")
        for part in parts:
            if part in exclude_dirs or part == "riftlynx-deploy.tar.gz":
                return None
            
        # Ignore locked dev/cache directories in .next
        if ".next" in parts and ("dev" in parts or "cache" in parts):
            return None
            
        return tarinfo

    with tarfile.open(TAR_PATH, "w:gz") as tar:
        for item in ["app", "lib", "public", "scripts", "supabase", ".next"]:
            item_path = os.path.join(LOCAL_DIR, item)
            if os.path.exists(item_path):
                tar.add(item_path, arcname=item, filter=filter_func)
        for item in ["ecosystem.config.js", "package.json", "package-lock.json", "tsconfig.json", "next.config.ts"]:
            item_path = os.path.join(LOCAL_DIR, item)
            if os.path.exists(item_path):
                tar.add(item_path, arcname=item)

    mb = os.path.getsize(TAR_PATH) / (1024 * 1024)
    print(f"[1/5] Archive created: {mb:.2f} MB", flush=True)

def run_deploy():
    print("\n[0/5] Building Next.js locally...", flush=True)
    subprocess.run("npm run build", shell=True, check=True)

    create_archive()

    ssh = get_ssh()

    # Create remote directory
    stream_command(ssh, f"mkdir -p {REMOTE_DIR}")

    # SFTP upload
    print("\n[2/5] Uploading archive & .env.local via SFTP...", flush=True)
    sftp = ssh.open_sftp()
    sftp.put(TAR_PATH, f"{REMOTE_DIR}/riftlynx-deploy.tar.gz")
    print("   Archive uploaded.", flush=True)
    
    env_local = os.path.join(LOCAL_DIR, ".env.local")
    if os.path.exists(env_local):
        sftp.put(env_local, f"{REMOTE_DIR}/.env.local")
        print("   .env.local uploaded.", flush=True)
    sftp.close()

    # Extract
    print("\n[3/5] Extracting archive on VPS...", flush=True)
    stream_command(ssh, f"cd {REMOTE_DIR} && tar -xzf riftlynx-deploy.tar.gz && rm -f riftlynx-deploy.tar.gz && ls -la")

    # Install packages
    print("\n[4/5] Installing dependencies on VPS...", flush=True)
    stream_command(ssh, f"cd {REMOTE_DIR} && npm install --no-audit --no-fund")

    # Build Next.js step removed (building locally instead)

    # PM2
    print("\n[5/5] Registering with PM2...", flush=True)
    stream_command(ssh, f"cd {REMOTE_DIR} && pm2 delete riftlynx-web riftlynx-worker || true")
    stream_command(ssh, f"cd {REMOTE_DIR} && pm2 start ecosystem.config.js")
    stream_command(ssh, "pm2 save")
    stream_command(ssh, "pm2 list")

    print("\n[5/5] Initial logs:", flush=True)
    stream_command(ssh, "pm2 logs --lines 20 --nostream")

    ssh.close()
    if os.path.exists(TAR_PATH):
        os.remove(TAR_PATH)

    print("\n==========================================", flush=True)
    print("🚀 Riftlynx 24/7 DEPLOYMENT COMPLETE!", flush=True)
    print(f"Web Dashboard: http://{VPS_HOST}:3000", flush=True)
    print("Autonomous Worker: RUNNING under PM2", flush=True)
    print("==========================================", flush=True)

if __name__ == "__main__":
    run_deploy()
