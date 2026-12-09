import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { defineConfig, loadEnv } from "vite";

// https://vite.dev/config/
export default defineConfig(({ command, mode, isPreview }) => {
  const env = loadEnv(mode, import.meta.dirname, "");
  const host = env.VITE_HOST === "true" ? true : env.VITE_HOST || undefined;
  const allowedHosts =
    env.VITE_ALLOWED_HOSTS === "true"
      ? true
      : env.VITE_ALLOWED_HOSTS
        ? env.VITE_ALLOWED_HOSTS.split(",")
            .map((h) => h.trim())
            .filter(Boolean)
        : undefined;

  return {
    // Relative asset paths: the same build works at the Docker root and under
    // the GitHub Pages subpath (/image-compressor/).
    base:
      command === "serve" && !isPreview && env.VITE_DEV_BASE
        ? env.VITE_DEV_BASE
        : "./",
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        "@": path.resolve(import.meta.dirname, "./src"),
      },
    },
    server: {
      ...(host !== undefined ? { host } : {}),
      ...(allowedHosts !== undefined ? { allowedHosts } : {}),
      open: true,
    },
    build: {
      target: "esnext",
      sourcemap: false,
    },
  };
});
