import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Command, CommandGroupSection } from "../shared/command-palette/types";
import { CommandPaletteProvider } from "../shared/command-palette/command-palette-provider";
import { useCommandPalette } from "../shared/command-palette/use-command-palette";
vi.mock("../shared/command-palette/command-palette-dialog", async () => {
  const { createElement: h } = await import("react");
  return {
    CommandPaletteDialog: (props: {
      isOpen: boolean;
      query: string;
      sections: CommandGroupSection[];
      onOpenChange: (open: boolean) => void;
      onQueryChange: (value: string) => void;
      onCommandSelect: (command: Command) => void;
    }) =>
      !props.isOpen
        ? null
        : h(
            "section",
            { role: "dialog" },
            h("input", {
              "aria-label": "Query",
              value: props.query,
              onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
                props.onQueryChange(event.target.value),
            }),
            h("button", { onClick: () => props.onOpenChange(false) }, "Close"),
            ...props.sections.flatMap((section) =>
              section.commands.map((command) =>
                h(
                  "button",
                  { key: command.id, onClick: () => props.onCommandSelect(command) },
                  command.title
                )
              )
            )
          ),
  };
});
function Open() {
  const palette = useCommandPalette();
  return <button onClick={palette.open}>Open palette</button>;
}
const privateCommand: Command = {
  id: "private-record",
  title: "Private Buyer",
  group: "CrmRecords",
  persistRecent: true,
  run: () => {},
};
beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
async function search() {
  fireEvent.click(screen.getByRole("button", { name: "Open palette" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Query" }), {
    target: { value: "Private" },
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300);
  });
}
describe("CRM asynchronous command boundaries", () => {
  it("aborts a former workspace query and hides a late result immediately", async () => {
    const deliveries: ((commands: Command[]) => void)[] = [];
    const load = vi.fn(
      (_query: string, _signal: AbortSignal) =>
        new Promise<Command[]>((resolve) => deliveries.push(resolve))
    );
    const navigate = vi.fn();
    const view = render(
      <CommandPaletteProvider
        initialNamespace="user:workspace-a"
        loadCommands={load}
        commandContext={{ navigate, openExternal: () => {} }}
      >
        <Open />
      </CommandPaletteProvider>
    );
    await search();
    const signal = load.mock.calls[0][1];
    view.rerender(
      <CommandPaletteProvider
        initialNamespace="user:workspace-b"
        loadCommands={load}
        commandContext={{ navigate, openExternal: () => {} }}
      >
        <Open />
      </CommandPaletteProvider>
    );
    expect(signal.aborted).toBe(true);
    await act(async () => {
      deliveries[0]([privateCommand]);
    });
    expect(screen.queryByRole("button", { name: "Private Buyer" })).toBeNull();
    expect(localStorage.length).toBe(0);
  });
  it("cancels a pending open when the user closes the palette", async () => {
    const navigate = vi.fn();
    let finish = () => {};
    const load = async () => [
      {
        ...privateCommand,
        run: (context: Parameters<Command["run"]>[0]) =>
          new Promise<void>((resolve) => {
            finish = () => {
              context.navigate("/crm/deals/private");
              resolve();
            };
          }),
      },
    ];
    render(
      <CommandPaletteProvider
        initialNamespace="user:workspace"
        loadCommands={load}
        commandContext={{ navigate, openExternal: () => {} }}
      >
        <Open />
      </CommandPaletteProvider>
    );
    await search();
    fireEvent.click(screen.getByRole("button", { name: "Private Buyer" }));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await act(async () => {
      finish();
    });
    expect(navigate).not.toHaveBeenCalled();
    expect(localStorage.getItem("corely:command-recents:user:workspace")).toBeNull();
  });
  it("keeps dynamic references out of recents while preserving static navigation history", async () => {
    const navigate = vi.fn();
    const load = async () => [
      {
        ...privateCommand,
        run: (context: Parameters<Command["run"]>[0]) => context.navigate("/crm/deals/private"),
      },
    ];
    const commands: Command[] = [
      {
        id: "menu:deals",
        title: "Deals",
        group: "Navigate",
        run: (context) => context.navigate("/crm/deals"),
      },
    ];
    render(
      <CommandPaletteProvider
        initialNamespace="user:workspace"
        initialCommands={commands}
        loadCommands={load}
        commandContext={{ navigate, openExternal: () => {} }}
      >
        <Open />
      </CommandPaletteProvider>
    );
    await search();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Private Buyer" }));
    });
    expect(navigate).toHaveBeenCalledWith("/crm/deals/private");
    expect(localStorage.getItem("corely:command-recents:user:workspace")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open palette" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Deals" }));
    });
    const stored = localStorage.getItem("corely:command-recents:user:workspace") ?? "";
    expect(stored).toContain("menu:deals");
    expect(stored).not.toContain("private-record");
    expect(stored).not.toContain("Private Buyer");
  });
});
