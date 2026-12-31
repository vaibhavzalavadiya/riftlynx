module.exports = {
  apps: [
    {
      name: "riftlynx-web",
      script: "npm",
      args: "start",
      cwd: "/root/riftlynx",
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: "350M",
      env: {
        NODE_ENV: "production",
        PORT: 3000,
      },
    },
    {
      name: "riftlynx-worker",
      script: "scripts/vps-runner.js",
      cwd: "/root/riftlynx",
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: "200M",
      env: {
        NODE_ENV: "production",
        APP_URL: "http://localhost:3000",
      },
    },
  ],
};
