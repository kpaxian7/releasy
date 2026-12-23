import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: "./",
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    // 默认 5173;预览/并行实例可用 PORT 环境变量改端口(不影响日常 npm run dev)
    port: Number(process.env.PORT) || 5173
  }
});
