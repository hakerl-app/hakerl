import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { clearDate, setDate, setTime } from "@/test/date";

import { DateField } from "./date-field";

// Saturday, 28 November 2026.
const NOW = new Date("2026-11-28T10:00:00.000Z");
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

function Field({
  start = "",
  startTime,
  clearable,
  onChange,
}: {
  start?: string;
  /** Given, the field offers a time. */
  startTime?: string;
  clearable?: boolean;
  onChange?: (date: string, time: string) => void;
}) {
  const [date, setDateValue] = useState(start);
  const [time, setTimeValue] = useState(startTime);
  return (
    <>
      <label htmlFor="due">Fälligkeit</label>
      <DateField
        id="due"
        value={date}
        {...(time === undefined ? {} : { time })}
        {...(clearable === undefined ? {} : { clearable })}
        onChange={(nextDate, nextTime) => {
          setDateValue(nextDate);
          if (startTime !== undefined) setTimeValue(nextTime);
          onChange?.(nextDate, nextTime);
        }}
      />
    </>
  );
}

const field = () => screen.getByRole("combobox", { name: "Fälligkeit" });
const focusedDay = () => (document.activeElement as HTMLElement | null)?.dataset["date"];

describe("the date field (V10)", () => {
  it("is a button in the form of a field that shows the day in words", () => {
    const { unmount } = render(<Field />);
    expect(field().tagName).toBe("BUTTON");
    expect(field()).toHaveTextContent("Datum wählen");
    expect(document.querySelector("input")).toBeNull();
    unmount();

    for (const [day, time, text] of [
      ["2026-11-28", undefined, "Heute"],
      ["2026-11-29", undefined, "Morgen"],
      ["2026-11-30", undefined, "Mo., 30. Nov."],
      ["2026-12-06", "14:00", "So., 6. Dez., 14:00"],
      ["2027-01-20", "", "Mi., 20. Jan. 2027"],
    ] as const) {
      const view = render(
        <Field start={day} {...(time === undefined ? {} : { startTime: time })} />,
      );
      expect(field()).toHaveTextContent(text);
      expect(field()).toHaveAttribute("data-value", day);
      view.unmount();
    }
  });

  it("opens the month with weeks from Monday; today is marked, the chosen day too", async () => {
    const user = userEvent.setup();
    render(<Field start="2026-11-17" />);
    await user.click(field());
    const popup = screen.getByRole("dialog", { name: "Datum wählen" });
    expect(field()).toHaveAttribute("aria-expanded", "true");
    const grid = within(popup).getByRole("grid", { name: "November 2026" });
    expect(
      within(grid)
        .getAllByRole("columnheader")
        .map((head) => head.textContent),
    ).toEqual(["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"]);
    // Six weeks; the first one starts on Monday, 26 October.
    const days = within(grid).getAllByRole("button");
    expect(days).toHaveLength(42);
    expect(days[0]).toHaveAttribute("data-date", "2026-10-26");
    expect(
      within(grid).getByRole("button", { name: "Samstag, 28. November 2026" }),
    ).toHaveAttribute("aria-current", "date");
    expect(within(grid).getByRole("gridcell", { selected: true })).toHaveTextContent("17");
    // The keyboard starts on the chosen day.
    expect(focusedDay()).toBe("2026-11-17");
  });

  it("takes a click on a day, closes and gives the focus back", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Field onChange={onChange} />);
    await user.click(field());
    await user.click(screen.getByRole("button", { name: "Donnerstag, 3. Dezember 2026" }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith("2026-12-03", "");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(field()).toHaveTextContent("Do., 3. Dez.");
    expect(field()).toHaveFocus();
  });

  it("is set with the keyboard alone: arrows through the days, Page keys through the months, Enter", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Field onChange={onChange} />);
    await user.tab();
    expect(field()).toHaveFocus();
    await user.keyboard("{Enter}");
    // Without a date the keyboard starts on today.
    expect(focusedDay()).toBe("2026-11-28");
    await user.keyboard("{ArrowRight}");
    expect(focusedDay()).toBe("2026-11-29");
    await user.keyboard("{ArrowDown}");
    expect(focusedDay()).toBe("2026-12-06");
    expect(screen.getByRole("grid", { name: "Dezember 2026" })).toBeInTheDocument();
    await user.keyboard("{ArrowLeft}{ArrowUp}");
    expect(focusedDay()).toBe("2026-11-28");
    await user.keyboard("{Home}");
    expect(focusedDay()).toBe("2026-11-23");
    await user.keyboard("{End}");
    expect(focusedDay()).toBe("2026-11-29");
    await user.keyboard("{PageDown}");
    expect(focusedDay()).toBe("2026-12-29");
    await user.keyboard("{PageDown}{PageDown}");
    // February has no 29th in 2027: the last day of the month.
    expect(focusedDay()).toBe("2027-02-28");
    await user.keyboard("{PageUp}");
    expect(focusedDay()).toBe("2027-01-28");
    await user.keyboard("{Shift>}{PageDown}{/Shift}");
    expect(focusedDay()).toBe("2028-01-28");
    await user.keyboard("{Shift>}{PageUp}{/Shift}{Enter}");
    expect(onChange).toHaveBeenCalledExactlyOnceWith("2027-01-28", "");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(field()).toHaveFocus();

    // Escape closes without a change.
    await user.keyboard("{Enter}{ArrowRight}{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("offers Heute, Morgen and Nächste Woche, which is the Monday after this week", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Field onChange={onChange} />);
    for (const [name, day] of [
      ["Heute", "2026-11-28"],
      ["Morgen", "2026-11-29"],
      ["Nächste Woche", "2026-11-30"],
    ] as const) {
      await user.click(field());
      await user.click(screen.getByRole("button", { name }));
      expect(onChange).toHaveBeenLastCalledWith(day, "");
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    }
    vi.setSystemTime(new Date("2026-11-30T10:00:00.000Z"));
    await user.click(field());
    await user.click(screen.getByRole("button", { name: "Nächste Woche" }));
    // On a Monday it is the Monday a week later.
    expect(onChange).toHaveBeenLastCalledWith("2026-12-07", "");
  });

  it("pages through the months with its two buttons", async () => {
    const user = userEvent.setup();
    render(<Field />);
    await user.click(field());
    await user.click(screen.getByRole("button", { name: "Nächster Monat" }));
    expect(screen.getByRole("grid", { name: "Dezember 2026" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Voriger Monat" }));
    await user.click(screen.getByRole("button", { name: "Voriger Monat" }));
    expect(screen.getByRole("grid", { name: "Oktober 2026" })).toBeInTheDocument();
  });

  it("is a day only unless it is given a time", async () => {
    const user = userEvent.setup();
    render(<Field start="2026-12-03" />);
    await user.click(field());
    expect(screen.queryByRole("button", { name: "Uhrzeit hinzufügen" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Uhrzeit")).not.toBeInTheDocument();
  });

  it("adds a time to a day: a field for hour and minute, read as people type it", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Field startTime="" onChange={onChange} />);
    await user.click(field());
    // No day yet: nothing to add a time to.
    expect(screen.queryByRole("button", { name: "Uhrzeit hinzufügen" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Donnerstag, 3. Dezember 2026" }));

    await user.click(field());
    await user.click(screen.getByRole("button", { name: "Uhrzeit hinzufügen" }));
    const time = screen.getByLabelText("Uhrzeit");
    // Something that is no time stays in the field and is said.
    await user.type(time, "25{Enter}");
    expect(screen.getByRole("alert")).toHaveTextContent("Bitte eine Uhrzeit wie 14:00 eingeben.");
    expect(time).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(onChange).toHaveBeenCalledTimes(1);

    await user.clear(time);
    await user.type(time, "9.30{Enter}");
    expect(onChange).toHaveBeenLastCalledWith("2026-12-03", "09:30");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(field()).toHaveTextContent("Do., 3. Dez., 09:30");
    expect(field()).toHaveAttribute("data-time", "09:30");

    // With a time the field for it is open at once, and another day keeps the time.
    await user.click(field());
    expect(screen.getByLabelText("Uhrzeit")).toHaveValue("09:30");
    await user.click(screen.getByRole("button", { name: "Freitag, 4. Dezember 2026" }));
    expect(onChange).toHaveBeenLastCalledWith("2026-12-04", "09:30");
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Uhrzeit entfernen" }));
    expect(onChange).toHaveBeenLastCalledWith("2026-12-04", "");
    expect(screen.getByRole("button", { name: "Uhrzeit hinzufügen" })).toBeInTheDocument();
  });

  it("removes the date with Entfernen, where that is allowed", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const view = render(<Field start="2026-12-03" startTime="14:00" onChange={onChange} />);
    await user.click(field());
    await user.click(screen.getByRole("button", { name: "Entfernen" }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith("", "");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(field()).toHaveTextContent("Datum wählen");
    // Nothing to remove without a date.
    await user.click(field());
    expect(screen.queryByRole("button", { name: "Entfernen" })).not.toBeInTheDocument();
    view.unmount();

    render(<Field start="2026-12-03" clearable={false} />);
    await user.click(field());
    expect(screen.queryByRole("button", { name: "Entfernen" })).not.toBeInTheDocument();
  });

  describe("what the review of step 1 found", () => {
    it("keeps the focus on the chosen day when the popup stays open for the time", async () => {
      const user = userEvent.setup();
      render(<Field start="2026-12-03" startTime="09:30" />);
      await user.click(field());
      await user.keyboard("{ArrowRight}{Enter}");
      expect(screen.getByRole("dialog")).toBeInTheDocument();
      expect(field()).toHaveAttribute("data-value", "2026-12-04");
      // The keyboard is still in the calendar, on the day that was chosen.
      expect(focusedDay()).toBe("2026-12-04");
      await user.keyboard("{ArrowRight}");
      expect(focusedDay()).toBe("2026-12-05");
    });

    it("moves the focus to 'Uhrzeit hinzufügen' when the time is removed", async () => {
      const user = userEvent.setup();
      render(<Field start="2026-12-03" startTime="09:30" />);
      await user.click(field());
      screen.getByRole("button", { name: "Uhrzeit entfernen" }).focus();
      await user.keyboard("{Enter}");
      expect(screen.getByRole("button", { name: "Uhrzeit hinzufügen" })).toHaveFocus();
    });

    it("offers no quick pick before the first day that may be chosen", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(<DateField aria-label="Ziel" value="" min="2026-11-29" onChange={onChange} />);
      await user.click(screen.getByRole("combobox", { name: "Ziel" }));
      // Today is 28 November: before the first day. Tomorrow and next week are allowed.
      expect(screen.queryByRole("button", { name: "Heute" })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Morgen" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Nächste Woche" })).toBeInTheDocument();
      expect(onChange).not.toHaveBeenCalled();
    });

    it("keeps the popup open and says so when a text that is no time is left by a click outside", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(
        <>
          <Field start="2026-12-03" startTime="" onChange={onChange} />
          <button type="button">Daneben</button>
        </>,
      );
      await user.click(field());
      await user.click(screen.getByRole("button", { name: "Uhrzeit hinzufügen" }));
      await user.type(screen.getByLabelText("Uhrzeit"), "25");
      await user.click(screen.getByRole("button", { name: "Daneben" }));
      // Nothing is dropped without a word: the popup is still there and names the problem.
      expect(screen.getByRole("alert")).toHaveTextContent("Bitte eine Uhrzeit wie 14:00 eingeben.");
      expect(screen.getByLabelText("Uhrzeit")).toHaveValue("25");
      expect(onChange).not.toHaveBeenCalled();
      // Escape gives the entry up on purpose.
      await user.click(screen.getByLabelText("Uhrzeit"));
      await user.keyboard("{Escape}");
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it("is set by the helpers the other tests use", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Field startTime="" onChange={onChange} />);
    await setDate(user, field(), "2031-03-14");
    expect(onChange).toHaveBeenLastCalledWith("2031-03-14", "");
    await setTime(user, field(), "16:00");
    expect(onChange).toHaveBeenLastCalledWith("2031-03-14", "16:00");
    await setDate(user, field(), "2020-01-01");
    expect(onChange).toHaveBeenLastCalledWith("2020-01-01", "16:00");
    await user.keyboard("{Escape}");
    await clearDate(user, field());
    expect(onChange).toHaveBeenLastCalledWith("", "");
  });
});
