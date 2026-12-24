import { act, render, screen } from "@testing-library/react";
import { createMemoryRouter, type RouteObject, RouterProvider, useLocation } from "react-router";
import { describe, expect, it, vi } from "vitest";

import { taskPanelOf } from "@/tasks/task-location";

import { KeptPage } from "./kept-page";

/** Counts how often the page is drawn; the parts that read the address are drawn anyway. */
const drawn = vi.fn();

function Address() {
  const { pathname, search } = useLocation();
  return <p>{pathname + search}</p>;
}

function Page() {
  drawn();
  return <Address />;
}

const pages: RouteObject[] = [{ path: "*", Component: Page }];

function Shell() {
  const location = useLocation();
  return (
    <KeptPage routes={pages} location={location} background={taskPanelOf(location)?.background} />
  );
}

describe("KeptPage", () => {
  it("does not draw the page behind again when a task opens and closes", async () => {
    const router = createMemoryRouter([{ path: "*", element: <Shell /> }], {
      initialEntries: ["/projects/1?ansicht=liste"],
    });
    render(<RouterProvider router={router} />);
    drawn.mockClear();
    const background = { pathname: "/projects/1", search: "?ansicht=liste", hash: "" };

    await act(() => router.navigate("/tasks/7", { state: { background } }));
    await act(() => router.navigate("/tasks/8", { state: { background } }));
    expect(screen.getByText("/projects/1?ansicht=liste")).toBeInTheDocument();
    await act(() => router.navigate(-2));
    expect(drawn).not.toHaveBeenCalled();
  });

  it("draws the page again for another address, also behind an open task", async () => {
    const router = createMemoryRouter([{ path: "*", element: <Shell /> }], {
      initialEntries: ["/my-day"],
    });
    render(<RouterProvider router={router} />);
    await act(() => router.navigate("/projects/1"));
    expect(screen.getByText("/projects/1")).toBeInTheDocument();
    const background = { pathname: "/projects/1", search: "?filter=hoch", hash: "" };
    await act(() => router.navigate("/tasks/7", { state: { background } }));
    expect(screen.getByText("/projects/1?filter=hoch")).toBeInTheDocument();
  });
});
