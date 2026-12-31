module.exports = {
  apps: [
    {
      name: "riftowl-web",
      script: "npm",
      args: "start",
      cwd: "/root/riftowl",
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
      name: "riftowl-worker",
      script: "scripts/vps-runner.js",
      cwd: "/root/riftowl",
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
