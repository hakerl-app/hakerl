import { createEvent, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { QuickField } from "./quick-field";

// The line for something new takes several pasted lines over (B8, plan
// step 2); a single line is pasted by the browser as always.

function paste(field: HTMLElement, text: string) {
  const event = createEvent.paste(field, {
    clipboardData: { getData: (type: string) => (type === "text/plain" ? text : "") },
  });
  fireEvent(field, event);
  return event;
}

function renderField(onPasteLines?: (lines: string[]) => void) {
  render(
    <QuickField
      label="Neue Aufgabe"
      placeholder="Neue Aufgabe"
      value=""
      onChange={vi.fn()}
      onSubmit={vi.fn()}
      {...(onPasteLines ? { onPasteLines } : {})}
    />,
  );
  return screen.getByRole("textbox", { name: "Neue Aufgabe" });
}

describe("the button of the line (V71)", () => {
  it("stands there once something is typed, and does what Enter does", () => {
    const onSubmit = vi.fn();
    const field = (value: string) => (
      <QuickField
        label="Neue Aufgabe"
        placeholder="Aufgabe anlegen"
        value={value}
        onChange={vi.fn()}
        onSubmit={onSubmit}
      />
    );
    const { rerender } = render(field(" "));
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    rerender(field("Drucker melden"));
    const button = screen.getByRole("button", { name: "Anlegen" });
    // The field keeps the focus, and with it a phone its keyboard.
    expect(fireEvent.pointerDown(button)).toBe(false);
    fireEvent.click(button);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});

describe("pasting into the line for something new (B8)", () => {
  it("hands several lines over, without pasting them", () => {
    const onPasteLines = vi.fn();
    const field = renderField(onPasteLines);
    const event = paste(field, "- Angebot schicken\n- Vertrag prüfen\n\n3) Rechnung");
    expect(onPasteLines).toHaveBeenCalledWith(["Angebot schicken", "Vertrag prüfen", "Rechnung"], {
      value: "",
      start: 0,
      end: 0,
    });
    expect(event.defaultPrevented).toBe(true);
  });

  it("leaves a single line, and a field without the handler, to the browser", () => {
    const onPasteLines = vi.fn();
    const field = renderField(onPasteLines);
    expect(paste(field, "Nur eine Zeile\n").defaultPrevented).toBe(false);
    expect(onPasteLines).not.toHaveBeenCalled();
  });

  it("pastes several lines as always where nobody takes them over", () => {
    const field = renderField();
    expect(paste(field, "Eins\nZwei").defaultPrevented).toBe(false);
  });
});
