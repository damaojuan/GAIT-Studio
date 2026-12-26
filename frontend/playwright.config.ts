import { defineConfig } from "@playwright/test";
const baseURL = "http://127.0.0.1:8776";
const python =
  process.env.STUDIO_PYTHON ||
  (process.platform === "win32"
    ? ".venv/Scripts/python.exe"
    : ".venv/bin/python");
export default defineConfig({
  testDir: "e2e",
  workers: 1,
  timeout: 25000,
  use: { baseURL, channel: process.env.STUDIO_BROWSER || "chrome" },
  webServer: {
    command:
      '"' +
      python +
      '" -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8776',
    cwd: "..",
    env: {
      GAIT_DEEPSEEK: "0",
      DEEPSEEK_API_KEY: "",
      OPENAI_API_KEY: "",
      GAIT_CLOUD_FILES: "0",
      GAIT_APPWORLD: "0",
      GAIT_RUNTIME_CONFIG: process.env.GAIT_TEST_WSL === "1" ? "local" : "off",
      GAIT_STUDIO_DATABASE_URL: "sqlite:///outputs/test-studio.db",
    },
    url: baseURL + "/api/v1/health",
    reuseExistingServer: false,
  },
});
