import { memo, type ReactElement, useState } from "react";
import { type Location, type RouteObject, useRoutes } from "react-router";

import type { Background } from "@/tasks/task-location";

type Place = Background & Partial<Pick<Location, "key">>;

const sameAddress = (a: Place, b: Place) =>
  a.pathname === b.pathname && a.search === b.search && a.hash === b.hash;

/**
 * Draws the routes for the page shown. While a task is open over it, that is the page behind
 * (`background`), and it stays the very same: a task that opens or closes over a page does not
 * draw that page again. On a board with a thousand cards this takes more than a second.
 */
export function KeptPage({
  routes,
  location,
  background,
}: {
  routes: RouteObject[];
  location: Location;
  background: Background | undefined;
}) {
  const [held, setHeld] = useState<Place>(background ?? location);
  // Behind a task only the address counts. Without one a new step of the history on the same
  // address is a new visit; coming back to the step held is not.
  const place = background
    ? sameAddress(held, background)
      ? held
      : background
    : held.key === location.key && sameAddress(held, location)
      ? held
      : location;
  if (place !== held) setHeld(place);
  return <Still place={place}>{useRoutes(routes, place)}</Still>;
}

/** Draws its content only for another place: useRoutes makes a new element on every call. */
const Still = memo(
  function Still({ children }: { place: Place; children: ReactElement | null }) {
    return children;
  },
  (before, after) => before.place === after.place,
);
