import { expect, test } from "bun:test";
import { act, useEffect } from "react";
import { testRender } from "@opentui/react/test-utils";
import { createMemoryRouter, RouterProvider } from "react-router";
import { RootLayout } from "../../layouts/root-layout";
import { useDialog } from "../../providers/dialog";
import { THEMES } from "../../theme";
import { SessionsDialogContent } from "./sessions-dialog";

for (const [width, height] of [[38, 14], [165, 48]] as const) {
  test(`history at ${width} columns handles loading, errors, retry, paging and search`, async () => {
    let attempts = 0;
    const first = Promise.withResolvers<void>();
    async function load(query: string, cursor?: string) {
      if (++attempts === 1) {
        await first.promise;
        throw new Error("Offline");
      }
      if (query) return { items: [], next: null };
      const row = { id: cursor ? "2" : "1", title: cursor ? "Older title" : "Latest title", workspace: null, createdAt: new Date().toISOString() };
      return { items: [row], next: cursor ? null : row.id };
    }
    function Fixture() {
      const { open } = useDialog();
      useEffect(() => {
        open({ title: "History", children: <SessionsDialogContent load={load} /> });
      }, [open]);
      return null;
    }
    const router = createMemoryRouter([{
      path: "/", element: <RootLayout />, children: [{ index: true, element: <Fixture /> }],
    }]);
    const ui = await testRender(<RouterProvider router={router} />, { width, height });
    async function frame() {
      await act(async () => Bun.sleep(10));
      await act(async () => ui.renderOnce());
      return ui.captureCharFrame();
    }
    try {
      expect(await frame()).toContain("Loading sessions");
      await act(async () => first.resolve());
      expect(await frame()).toContain("Enter to retry");
      await act(async () => ui.mockInput.pressEnter());
      expect(await frame()).toContain("Latest title");
      await act(async () => ui.mockInput.pressKey("F3"));
      expect(await frame()).toContain("Older title");
      await act(async () => ui.mockInput.pressKey("F2"));
      expect(await frame()).toContain("Latest title");
      await act(async () => ui.mockInput.typeText("unknown"));
      await act(async () => Bun.sleep(200));
      expect(await frame()).toContain("No matching sessions");
    } finally {
      await act(async () => ui.renderer.destroy());
      router.dispose();
    }
  });
}

test("all named themes have distinct names and valid RGB colors", () => {
  expect(new Set(THEMES.map((t) => t.name)).size).toBe(THEMES.length);
  for (const theme of THEMES) {
    expect(Object.values(theme.colors).every((value) => /^#[\da-f]{6}$/i.test(value))).toBe(true);
  }
});
