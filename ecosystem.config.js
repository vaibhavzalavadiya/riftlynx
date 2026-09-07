module.exports = {
  apps: [
    {
      name: "Nexovue-web",
      script: "npm",
      args: "start",
      cwd: "/root/Nexovue",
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
      name: "Nexovue-worker",
      script: "scripts/vps-runner.js",
      cwd: "/root/Nexovue",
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
