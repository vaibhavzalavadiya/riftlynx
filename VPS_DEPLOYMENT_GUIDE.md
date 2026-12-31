# Riftlynx VPS Deployment Guide

This guide covers the optional legacy VPS setup. Local research does not require
a VPS. The scripts use the `RIFTLYNX_VPS_PASSWORD` process environment variable.
Keep it outside version control. The PM2 names are `riftlynx-web` and
`riftlynx-worker`. Existing hosts are not renamed automatically.

This guide explains how to update your live VPS with new code whenever you make changes and push them to GitHub.

## 1. Connect to your VPS
Open a terminal on your Windows PC and connect via SSH:
```bash
ssh root@152.228.227.85 -p 20057
```
*(Enter your password when prompted)*

## 2. Navigate to the Project Directory
Once logged in, always make sure you are in the correct folder:
```bash
cd /root/nexbrief
```

## 3. Pull the Latest Code
Fetch the latest changes you pushed to the `main` branch on GitHub:
```bash
git pull origin main
```
*(If prompted for a password, remember to use your GitHub Personal Access Token, not your account password)*

## 4. Install Dependencies (Optional but Recommended)
If you added any new packages (e.g., using `npm install <package>` locally), you need to install them on the server too:
```bash
npm install
```

## 5. Rebuild the App
Next.js needs to create a new production build with your updated code. **Do not press Ctrl+C while this is running.** Wait for it to completely finish.
```bash
npm run build
```

## 6. Restart the Live Servers
Tell PM2 to restart both the web dashboard and the background worker so they use the new build:
```bash
pm2 restart nexbrief-web nexbrief-worker
```

---

### Troubleshooting Commands
If things go wrong, these commands will help you figure out why:

* **View Web Server Logs** (Check for UI/API crashes):
  ```bash
  pm2 logs nexbrief-web --lines 50
  ```
* **View Worker Logs** (Check if ingestion/AI is running):
  ```bash
  pm2 logs nexbrief-worker --lines 50
  ```
* **Check Status of All Apps**:
  ```bash
  pm2 status
  ```
