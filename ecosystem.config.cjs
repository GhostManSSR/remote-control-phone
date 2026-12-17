const path = require('node:path');

const currentDir = path.join(__dirname, 'current');

module.exports = {
  apps: [
    {
      name: 'remote-control-phone',
      script: path.join(currentDir, 'server.mjs'),
      cwd: currentDir,
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      max_memory_restart: '256M',
      env_production: {
        NODE_ENV: 'production',
        HOST: '127.0.0.1',
        PORT: 8787,
      },
    },
  ],
};
