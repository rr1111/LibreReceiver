import { defineConfig } from "vite";

export default defineConfig({
  server: {
    watch: {
      ignored: [
        "**/build/**",
        "**/dist/**",
        "**/.flatpak-builder/**",
        "**/node_modules/**",
        "**/flatpak-build/**",
        "**/.flatpak/**",
      ],
    },
  },
});
