import { createCliRenderer } from "@opentui/core";
import { createRoot } from "@opentui/react";
import { RouterProvider } from "react-router";
import { createRouter } from "./router";
import { APP_TITLE } from "./lib/workspace-state";

const router = createRouter();

function App() {
  return <RouterProvider router={router} />
}

const renderer = await createCliRenderer({
  targetFps: 60,
  exitOnCtrlC: false,
});
renderer.setTerminalTitle(APP_TITLE);
createRoot(renderer).render(<App />);
