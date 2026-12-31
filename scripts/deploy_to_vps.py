import os
import sys
import tarfile
import paramiko

# Ensure UTF-8 output on Windows console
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

def create_tarball():
    print("[1/6] Creating deployment archive (excluding node_modules and .next)...")
    if os.path.exists(TAR_PATH):
        os.remove(TAR_PATH)

    exclude_dirs = {"node_modules", ".next", ".git"}
    exclude_files = {"riftlynx-deploy.tar.gz"}

    def filter_func(tarinfo):
        parts = tarinfo.name.replace("\\", "/").split("/")
        for part in parts:
            if part in exclude_dirs or part in exclude_files:
                return None
        return tarinfo

    with tarfile.open(TAR_PATH, "w:gz") as tar:
        for item in ["app", "lib", "public", "scripts", "supabase"]:
            item_path = os.path.join(LOCAL_DIR, item)
            if os.path.exists(item_path):
                tar.add(item_path, arcname=item, filter=filter_func)
        for item in ["ecosystem.config.js", "package.json", "package-lock.json", "tsconfig.json", "next.config.ts"]:
            item_path = os.path.join(LOCAL_DIR, item)
            if os.path.exists(item_path):
                tar.add(item_path, arcname=item)

    size_mb = os.path.getsize(TAR_PATH) / (1024 * 1024)
    print(f"[1/6] Archive created: {size_mb:.2f} MB")

def run_cmd(client, cmd, check=True):
    print(f"\n>> [VPS] {cmd}")
    stdin, stdout, stderr = client.exec_command(cmd, get_pty=True)
    out = stdout.read().decode("utf-8", errors="replace")
    err = stderr.read().decode("utf-8", errors="replace")
    if out:
        print(out)
    if err:
        print("STDERR:", err)
    code = stdout.channel.recv_exit_status()
    print(f"Exit code: {code}")
    if check and code != 0:
        raise RuntimeError(f"Command failed with exit code {code}: {cmd}")
    return code, out

def deploy():
    create_tarball()

    ssh = paramiko.SSHClient()
    ssh.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    print(f"[2/6] Connecting to {VPS_HOST}:{VPS_PORT}...")
    ssh.connect(VPS_HOST, port=VPS_PORT, username=VPS_USER, password=VPS_PASS, timeout=20)
    print("[2/6] Connected successfully.")

    sftp = ssh.open_sftp()
    print(f"[3/6] Ensuring remote directory {REMOTE_DIR} exists...")
    run_cmd(ssh, f"mkdir -p {REMOTE_DIR}")

    print("[3/6] Uploading archive to VPS...")
    sftp.put(TAR_PATH, f"{REMOTE_DIR}/riftlynx-deploy.tar.gz")
    print("[3/6] Uploaded archive.")

    env_local_path = os.path.join(LOCAL_DIR, ".env.local")
    if os.path.exists(env_local_path):
        print("[3/6] Uploading .env.local to VPS...")
        sftp.put(env_local_path, f"{REMOTE_DIR}/.env.local")
        print("[3/6] Uploaded .env.local.")

    sftp.close()

    # Extract
    print("[4/6] Extracting archive...")
    run_cmd(ssh, f"cd {REMOTE_DIR} && tar -xzf riftlynx-deploy.tar.gz && rm -f riftlynx-deploy.tar.gz")
    
    # npm install
    print("\n[5/6] Installing Node dependencies on VPS...")
    run_cmd(ssh, f"cd {REMOTE_DIR} && npm install")

    # Build
    print("\n[5/6] Building Next.js for production...")
    run_cmd(ssh, f"cd {REMOTE_DIR} && NODE_OPTIONS=\"--max-old-space-size=768\" npm run build")

    # PM2
    print("\n[6/6] Starting / Reloading PM2 processes...")
    code, out = run_cmd(ssh, f"cd {REMOTE_DIR} && pm2 startOrReload ecosystem.config.js", check=False)
    if code != 0:
        run_cmd(ssh, f"cd {REMOTE_DIR} && pm2 start ecosystem.config.js")

    run_cmd(ssh, "pm2 save")
    run_cmd(ssh, "pm2 list")

    print("\n[6/6] Checking process logs...")
    run_cmd(ssh, "pm2 logs --lines 20 --nostream", check=False)

    ssh.close()

    # Clean local archive
    if os.path.exists(TAR_PATH):
        os.remove(TAR_PATH)

    print("\nSUCCESS: Deployment completed successfully!")

if __name__ == "__main__":
    deploy()
