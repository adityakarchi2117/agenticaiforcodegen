import { SUPPORTED_CHAT_MODELS } from "@nightcode/shared";
import { 
  AgentsDialogContent,
  ModelsDialogContent,
  RenameSessionDialogContent,
  SessionsDialogContent,
  ThemeDialogContent,
} from "../dialogs";
import type { Command } from "./types";

import { performLogin } from "../../lib/oauth";
import { clearAuth } from "../../lib/auth";
import { undoLastEdit } from "../../lib/undo-stack";

export const COMMANDS: Command[] = [
  {
    name: "new",
    description: "Start a new conversation",
    value: "/new",
    action: (ctx) => {
      ctx.navigate("/");
    },
  },
  {
    name: "agents",
    description: "Switch agents",
    value: "/agents",
    action: (ctx) => {
      ctx.dialog.open({
        title: "Select Agent",
        children: <AgentsDialogContent currentMode={ctx.mode} onSelectMode={ctx.setMode} />,
      })
    },
  },
  {
    name: "models",
    description: "Select AI model for generation",
    value: "/models",
    action: (ctx) => {
      ctx.dialog.open({
        title: "Select Model",
        children: (
          <ModelsDialogContent
            models={SUPPORTED_CHAT_MODELS.map((model) => model.id)}
            onSelectModel={ctx.setModel}
          />
        ),
      })
    },
  },
  {
    name: "sessions",
    description: "Browse, rename, or delete sessions",
    value: "/sessions",
    action: (ctx) => {
      ctx.dialog.open({
        title: "Sessions",
        children: <SessionsDialogContent />,
      })
    },
  },
  {
    name: "rename",
    description: "Rename the current session",
    value: "/rename",
    action: (ctx) => {
      if (!ctx.sessionId) {
        ctx.toast.show({ variant: "error", message: "Open a session first to rename it." });
        return;
      }
      ctx.dialog.open({
        title: "Rename Session",
        children: <RenameSessionDialogContent sessionId={ctx.sessionId} />,
      });
    },
  },
  {
    name: "undo",
    description: "Undo the last writeFile or editFile change",
    value: "/undo",
    action: async (ctx) => {
      if (!ctx.sessionId) {
        ctx.toast.show({ variant: "error", message: "Open a session first to undo edits." });
        return;
      }
      try {
        const result = await undoLastEdit(ctx.sessionId);
        if (!result.undone) {
          ctx.toast.show({ variant: "info", message: result.reason });
          return;
        }
        ctx.toast.show({
          variant: "success",
          message:
            result.action === "deleted"
              ? `Undid creation of ${result.path}`
              : `Restored ${result.path}`,
        });
      } catch (error) {
        ctx.toast.show({
          variant: "error",
          message: error instanceof Error ? error.message : "Failed to undo edit",
        });
      }
    },
  },
  {
    name: "theme",
    description: "Change color theme",
    value: "/theme",
    action: (ctx) => {
      ctx.dialog.open({
        title: "Select Theme",
        children: <ThemeDialogContent />,
      })
    },
  },
  {
    name: "login",
    description: "Sign in with your browser",
    value: "/login",
    action: async (ctx) => {
      ctx.toast.show({ message: "Opening browser to sign in..." });

      try {
        await performLogin();
        ctx.navigate("/");
        ctx.toast.show({ variant: "success", message: "Signed in" });
      } catch (error) {
        const message = error instanceof Error 
          ? error.message 
          : "Sign in failed or timed out";

        ctx.toast.show({ variant: "error", message });
      }
    },
  },
  {
    name: "logout",
    description: "Sign out of your account",
    value: "/logout",
    action: (ctx) => {
      try {
        clearAuth();
        ctx.navigate("/");
        ctx.toast.show({ variant: "success", message: "Signed out" });
      } catch {
        ctx.toast.show({ variant: "error", message: "Could not remove saved credentials. Check file permissions and retry." });
      }
    },
  },
  {
    name: "exit",
    description: "Quit the application",
    value: "/exit",
    action: (ctx) => {
      ctx.exit();
    },
  },
];
