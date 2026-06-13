module.exports = {
  apps: [
    {
      name: "screenflow-server",
      script: "./dist/index.js",
      instances: "max", // Scale across all available CPU cores
      exec_mode: "cluster", // Enable clustering
      env: {
        NODE_ENV: "production"
      },
      max_memory_restart: "1G", // Auto-restart if memory leaks
      error_file: "./logs/err.log",
      out_file: "./logs/out.log",
      merge_logs: true
    }
  ]
}
