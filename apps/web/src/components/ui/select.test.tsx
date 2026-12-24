import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { choose, entriesOf } from "@/test/select";

import { Select, type SelectOption } from "./select";

const PRIORITIES: SelectOption[] = [
  { value: "NONE", label: "Keine" },
  { value: "LOW", label: "Niedrig" },
  { value: "MEDIUM", label: "Mittel" },
  { value: "HIGH", label: "Hoch" },
];
const PEOPLE: SelectOption[] = [
  "Anna Kern",
  "Bernd Huber",
  "Clara Moser",
  "David Lang",
  "Eva Winter",
  "Franz Gruber",
  "Greta Bauer",
  "Hans Maier",
  "Ida Wolf",
].map((name) => ({ value: name.toLowerCase().replace(" ", "."), label: name }));

function Field({
  options,
  start,
  onChange,
}: {
  options: SelectOption[];
  start: string | null;
  onChange?: (value: string) => void;
}) {
  const [value, setValue] = useState(start);
  return (
    <>
      <label htmlFor="field">Priorität</label>
      <Select
        id="field"
        value={value}
        placeholder="Bitte wählen"
        options={options}
        onValueChange={(next) => {
          setValue(next);
          onChange?.(next);
        }}
      />
    </>
  );
}

describe("the select (V8)", () => {
  it("is a button in the form of a field that shows the chosen entry", () => {
    render(<Field options={PRIORITIES} start="MEDIUM" />);
    const select = screen.getByRole("combobox", { name: "Priorität" });
    expect(select.tagName).toBe("BUTTON");
    expect(select).toHaveTextContent("Mittel");
    expect(select).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("shows the placeholder while nothing is chosen", () => {
    render(<Field options={PRIORITIES} start={null} />);
    expect(screen.getByRole("combobox", { name: "Priorität" })).toHaveTextContent("Bitte wählen");
  });

  it("opens a list with one row per entry; the chosen one is marked; a click chooses", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Field options={PRIORITIES} start="MEDIUM" onChange={onChange} />);
    const select = screen.getByRole("combobox", { name: "Priorität" });
    await user.click(select);
    expect(select).toHaveAttribute("aria-expanded", "true");
    const list = screen.getByRole("listbox", { name: "Auswählen" });
    expect(entriesOf(list)).toEqual(["Keine", "Niedrig", "Mittel", "Hoch"]);
    expect(within(list).getByRole("option", { name: "Mittel" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(within(list).getByRole("option", { name: "Hoch" })).toHaveAttribute(
      "aria-selected",
      "false",
    );

    await user.click(within(list).getByRole("option", { name: "Hoch" }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith("HIGH");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(select).toHaveTextContent("Hoch");
    // The keyboard is back at the field.
    expect(select).toHaveFocus();
  });

  it("is operated with the keyboard alone: open, arrows, Enter; Escape closes without a change", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Field options={PRIORITIES} start="LOW" onChange={onChange} />);
    const select = screen.getByRole("combobox", { name: "Priorität" });
    await user.tab();
    expect(select).toHaveFocus();
    await user.keyboard("{Enter}");
    const list = screen.getByRole("listbox");
    expect(list).toHaveFocus();
    // The list starts at the chosen entry.
    const active = () =>
      document.getElementById(list.getAttribute("aria-activedescendant") ?? "")?.textContent;
    expect(active()).toBe("Niedrig");
    await user.keyboard("{ArrowDown}");
    expect(active()).toBe("Mittel");
    await user.keyboard("{End}");
    expect(active()).toBe("Hoch");
    await user.keyboard("{ArrowDown}");
    expect(active()).toBe("Hoch");
    await user.keyboard("{Home}{ArrowDown}{ArrowDown}");
    expect(active()).toBe("Mittel");
    await user.keyboard("{Enter}");
    expect(onChange).toHaveBeenCalledExactlyOnceWith("MEDIUM");
    expect(select).toHaveFocus();
    expect(select).toHaveTextContent("Mittel");

    // Escape closes and changes nothing.
    await user.keyboard(" ");
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    await user.keyboard("{ArrowDown}{Escape}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(select).toHaveFocus();
  });

  it("jumps to an entry by typing its first letters", async () => {
    const user = userEvent.setup();
    render(<Field options={PRIORITIES} start="NONE" />);
    await user.click(screen.getByRole("combobox", { name: "Priorität" }));
    const list = screen.getByRole("listbox");
    const active = () =>
      document.getElementById(list.getAttribute("aria-activedescendant") ?? "")?.textContent;
    await user.keyboard("h");
    expect(active()).toBe("Hoch");
    await user.keyboard("{Enter}");
    expect(screen.getByRole("combobox", { name: "Priorität" })).toHaveTextContent("Hoch");
  });

  it("has a search field on top from eight entries on; typing narrows the list", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Field options={PEOPLE} start={null} onChange={onChange} />);
    await user.click(screen.getByRole("combobox", { name: "Priorität" }));
    const search = screen.getByRole("combobox", { name: "Suchen in: Auswählen" });
    expect(search).toHaveFocus();
    const list = screen.getByRole("listbox");
    expect(entriesOf(list)).toHaveLength(9);

    await user.keyboard("er");
    expect(entriesOf(list)).toEqual([
      "Anna Kern",
      "Bernd Huber",
      "Clara Moser",
      "Eva Winter",
      "Franz Gruber",
      "Greta Bauer",
      "Hans Maier",
    ]);
    await user.keyboard("{ArrowDown}{Enter}");
    expect(onChange).toHaveBeenCalledExactlyOnceWith("bernd.huber");

    // Nothing fits: the list says so.
    await user.click(screen.getByRole("combobox", { name: "Priorität" }));
    await user.keyboard("xyz");
    expect(screen.getByText("Keine Treffer.")).toBeInTheDocument();
  });

  describe("what the review of step 1 found", () => {
    const FOLDERS: SelectOption[] = [
      { value: "", label: "Kein Ordner" },
      { value: "a", label: "Kunden A" },
      { value: "b", label: "Kunden B" },
    ];

    it("reads a space as part of the name while a name is being typed", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(<Field options={FOLDERS} start="" onChange={onChange} />);
      await user.click(screen.getByRole("combobox", { name: "Priorität" }));
      await user.keyboard("kunden b");
      // The list is still open, on the entry the whole name stands for.
      const list = screen.getByRole("listbox");
      expect(
        document.getElementById(list.getAttribute("aria-activedescendant") ?? "")?.textContent,
      ).toBe("Kunden B");
      expect(onChange).not.toHaveBeenCalled();
      await user.keyboard("{Enter}");
      expect(onChange).toHaveBeenCalledExactlyOnceWith("b");
    });

    it("opens with the arrow keys and by typing, like the select it replaces", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(<Field options={PRIORITIES} start="LOW" onChange={onChange} />);
      await user.tab();
      await user.keyboard("{ArrowDown}");
      const active = () => {
        const list = screen.getByRole("listbox");
        return document.getElementById(list.getAttribute("aria-activedescendant") ?? "")
          ?.textContent;
      };
      // Opening changes nothing yet: the list stands on the chosen entry.
      expect(active()).toBe("Niedrig");
      expect(onChange).not.toHaveBeenCalled();
      await user.keyboard("{Escape}");
      await user.keyboard("{ArrowUp}");
      expect(screen.getByRole("listbox")).toBeInTheDocument();
      await user.keyboard("{Escape}");
      // A letter opens the list on the first entry that begins with it.
      await user.keyboard("h");
      expect(active()).toBe("Hoch");
      await user.keyboard("{Enter}");
      expect(onChange).toHaveBeenCalledExactlyOnceWith("HIGH");
    });

    it("keeps its place on the chosen entry when entries arrive while it is open", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      const few: SelectOption[] = [
        { value: "", label: "Wie das Projekt" },
        { value: "c", label: "Carla" },
      ];
      const more: SelectOption[] = [
        { value: "", label: "Wie das Projekt" },
        { value: "a", label: "Anna" },
        { value: "b", label: "Bernd" },
        { value: "c", label: "Carla" },
      ];
      const view = (options: SelectOption[]) => (
        <Select aria-label="Kunde" value="c" onValueChange={onChange} options={options} />
      );
      const { rerender } = render(view(few));
      await user.click(screen.getByRole("combobox", { name: "Kunde" }));
      rerender(view(more));
      const list = screen.getByRole("listbox");
      expect(
        document.getElementById(list.getAttribute("aria-activedescendant") ?? ""),
      ).toHaveTextContent("Carla");
      // Enter on the entry that is chosen already changes nothing.
      await user.keyboard("{Enter}");
      expect(onChange).not.toHaveBeenCalled();

      // A list that grows long gets its search field, and the keyboard goes into it.
      await user.click(screen.getByRole("combobox", { name: "Kunde" }));
      rerender(view([...more, ...PEOPLE]));
      expect(await screen.findByRole("combobox", { name: /^Suchen in/ })).toHaveFocus();
      await user.keyboard("bern{Enter}");
      expect(onChange).toHaveBeenCalledExactlyOnceWith("b");
    });

    it("does not say 'Keine Treffer' for a list that is empty without a search", async () => {
      const user = userEvent.setup();
      render(<Select aria-label="Kunde" value={null} onValueChange={vi.fn()} options={[]} />);
      await user.click(screen.getByRole("combobox", { name: "Kunde" }));
      expect(screen.queryByText("Keine Treffer.")).not.toBeInTheDocument();
      expect(screen.getByText("Keine Einträge.")).toBeInTheDocument();
    });

    it("keeps the focus after a choice when it is busy saving, and takes no second choice meanwhile", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      function Saving() {
        const [value, setValue] = useState("LOW");
        const [busy, setBusy] = useState(false);
        return (
          <Select
            aria-label="Priorität"
            value={value}
            busy={busy}
            options={PRIORITIES}
            onValueChange={(next) => {
              onChange(next);
              setValue(next);
              // As a request does: busy at once, done a moment later.
              setTimeout(() => {
                setBusy(true);
              }, 0);
              setTimeout(() => {
                setBusy(false);
              }, 60);
            }}
          />
        );
      }
      render(<Saving />);
      const select = screen.getByRole("combobox", { name: "Priorität" });
      select.focus();
      await user.keyboard("{Enter}{ArrowDown}{Enter}");
      expect(onChange).toHaveBeenCalledExactlyOnceWith("MEDIUM");
      await waitFor(() => {
        expect(select).toHaveAttribute("aria-busy", "true");
      });
      // Busy: it does not open, but it is not switched off, so the focus stays.
      await user.keyboard("{Enter}");
      expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
      expect(select).toHaveFocus();
      await waitFor(() => {
        expect(select).not.toHaveAttribute("aria-busy");
      });
      expect(select).toHaveFocus();
    });

    it("keeps its button, and the focus on it, when the window gets as narrow as a phone", async () => {
      let narrow = false;
      const listeners = new Set<() => void>();
      vi.stubGlobal("matchMedia", () => ({
        get matches() {
          return narrow;
        },
        addEventListener: (_: string, listener: () => void) => listeners.add(listener),
        removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
      }));
      try {
        const user = userEvent.setup();
        render(<Field options={PRIORITIES} start="LOW" />);
        await user.tab();
        const select = screen.getByRole("combobox", { name: "Priorität" });
        expect(select).toHaveFocus();
        act(() => {
          narrow = true;
          for (const listener of listeners) listener();
        });
        // The same button, still in focus.
        expect(screen.getByRole("combobox", { name: "Priorität" })).toBe(select);
        expect(select).toHaveFocus();
        // On a phone the list comes as a sheet: a dialog with the list in it.
        await user.keyboard("{Enter}");
        expect(within(screen.getByRole("dialog")).getByRole("listbox")).toBeInTheDocument();
        await user.keyboard("{ArrowDown}{Enter}");
        expect(select).toHaveTextContent("Mittel");
        expect(select).toHaveFocus();
      } finally {
        vi.unstubAllGlobals();
      }
    });
  });

  it("leaves the focus where the user went when the list closes over a click or a tab elsewhere", async () => {
    const user = userEvent.setup();
    render(
      <>
        <Field options={PRIORITIES} start="LOW" />
        <input aria-label="Notiz" />
      </>,
    );
    const select = screen.getByRole("combobox", { name: "Priorität" });
    const other = screen.getByRole("textbox", { name: "Notiz" });
    // A click on another field closes the list; the focus stays in that field.
    await user.click(select);
    await screen.findByRole("listbox");
    await user.click(other);
    await waitFor(() => {
      expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    });
    expect(other).toHaveFocus();
    // The same when the focus is moved there without a click.
    await user.click(select);
    await screen.findByRole("listbox");
    act(() => {
      other.focus();
    });
    await waitFor(() => {
      expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    });
    expect(other).toHaveFocus();
    // Escape is no such thing: the focus goes back to the select.
    await user.click(select);
    await screen.findByRole("listbox");
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(select).toHaveFocus();
    });
  });

  it("can be chosen from with the helper the other tests use, by value or by words", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Field options={PRIORITIES} start="NONE" onChange={onChange} />);
    const select = screen.getByRole("combobox", { name: "Priorität" });
    await choose(user, select, "HIGH");
    await choose(user, select, "Niedrig");
    expect(onChange.mock.calls).toEqual([["HIGH"], ["LOW"]]);
    expect(select).toHaveAttribute("data-value", "LOW");
  });
});
