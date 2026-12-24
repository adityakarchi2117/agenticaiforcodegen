import { test, expect } from "bun:test";
import { act, useEffect } from "react";
import { testRender } from "@opentui/react/test-utils";
import { KeyboardLayerProvider, useKeyboardLayer } from "../../providers/keyboard-layer";
import { ThemeProvider } from "../../providers/theme";
import { ApprovalCard } from "./approval-card";

test("an approval behind a dialog cannot capture Enter or Ctrl+A, and V reveals the complete action", async () => {
  const actions: string[] = [];
  function Fixture() {
    const { push, pop } = useKeyboardLayer();
    useEffect(() => {
      push("dialog", () => {
        pop("dialog");
        return true;
      });
      push("approval");
    }, [push, pop]);
    return (
      <ApprovalCard
        approval={{
          toolCallId: "1",
          toolName: "bash",
          input: { command: "echo line\n".repeat(10) + "echo final" },
        }}
        onAllowOnce={() => actions.push("once")}
        onAllowSession={() => actions.push("session")}
        onReject={() => actions.push("reject")}
      />
    );
  }
  const ui = await testRender(
    <ThemeProvider><KeyboardLayerProvider><Fixture /></KeyboardLayerProvider></ThemeProvider>,
    { width: 100, height: 35 },
  );
  try {
    await ui.renderOnce();
    expect(ui.captureCharFrame()).toContain("View full action");
    act(() => ui.mockInput.pressEnter());
    act(() => ui.mockInput.pressCtrlC());
    act(() => ui.mockInput.pressKey("a", { ctrl: true }));
    expect(actions).toEqual([]);
    act(() => ui.mockInput.pressKey("v"));
    await ui.renderOnce();
    expect(ui.captureCharFrame()).toContain("echo final");
    act(() => ui.mockInput.pressEnter());
    expect(actions).toEqual(["once"]);
  } finally {
    await act(async () => ui.renderer.destroy());
  }
});
