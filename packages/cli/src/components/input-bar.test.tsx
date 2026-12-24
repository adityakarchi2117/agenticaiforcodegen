import { test, expect } from "bun:test";
import { act } from "react";
import { testRender } from "@opentui/react/test-utils";
import { createMemoryRouter, RouterProvider } from "react-router";
import { RootLayout } from "../layouts/root-layout";
import { InputBar } from "./input-bar";

test("terminal input switches mode, selects an agent, and submits a trimmed prompt", async () => {
  const prompts: string[] = [];
  const router = createMemoryRouter([{
    path: "/",
    element: <RootLayout />,
    children: [{ index: true, element: <InputBar onSubmit={(text) => prompts.push(text)} /> }],
  }]);
  const ui = await testRender(<RouterProvider router={router} />, { width: 90, height: 30 });
  try {
    await act(async () => ui.mockInput.pressTab());
    await act(async () => ui.renderOnce());
    expect(ui.captureCharFrame()).toContain("PLAN");
    await act(async () => ui.mockInput.typeText("/agents"));
    await act(async () => ui.mockInput.pressEnter());
    await act(async () => ui.renderOnce());
    expect(ui.captureCharFrame()).toContain("Select Agent");
    await act(async () => ui.mockInput.pressEnter());
    await act(async () => ui.renderOnce());
    expect(ui.captureCharFrame()).toContain("BUILD");
    await act(async () => ui.mockInput.typeText("  explain this  "));
    await act(async () => ui.mockInput.pressEnter());
    expect(prompts).toEqual(["explain this"]);
  } finally {
    await act(async () => ui.renderer.destroy());
    router.dispose();
  }
});
