import type { ThemeBackground, ThemeBlur } from "@hakerl/shared";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

import { useTheme } from "./theme-context";

// The steps of a picture, from the quietest to the strongest (styles/theme.css). None is
// stronger than the tint of the colour template, on which every text is readable; and they are
// solid, so shapes that lie over each other never add up to more (backdrop.test.ts).
const S1 = "fill-(--scene-1)";
const S2 = "fill-(--scene-2)";
const S3 = "fill-(--scene-3)";
const L2 = "fill-none stroke-(--scene-2)";
const L3 = "fill-none stroke-(--scene-3)";

/** One leaf that points up from (0, 0), with its rib. */
const Leaf = ({ at, className }: { at: string; className: string }) => (
  <g transform={at}>
    <path className={className} d="M0 0C-70 -60 -80 -190 0 -300C80 -190 70 -60 0 0Z" />
    <path className="fill-none stroke-(--scene-0)" strokeWidth={4} d="M0 0V-250" />
  </g>
);

/** The pictures, drawn on 1440 × 900 with what matters at the bottom and on the right. */
const SCENES: Record<Exclude<ThemeBackground, "none">, ReactNode> = {
  waves: (
    <>
      <path className={S1} d="M0 560C240 470 430 640 720 580S1190 420 1440 500V900H0Z" />
      <path className={S2} d="M0 690C260 610 470 770 760 700S1230 560 1440 640V900H0Z" />
      <path className={S3} d="M0 810C230 750 480 870 790 810S1250 710 1440 770V900H0Z" />
    </>
  ),
  mountains: (
    <>
      <circle className={S2} cx={1130} cy={270} r={92} />
      <path
        className={S1}
        d="M0 640L190 470L330 590L560 380L770 610L960 440L1170 640L1310 530L1440 630V900H0Z"
      />
      <path className={S2} d="M0 760L230 620L420 740L690 570L930 750L1150 610L1440 770V900H0Z" />
      <path className={S3} d="M0 850C300 780 560 880 860 830S1270 790 1440 830V900H0Z" />
    </>
  ),
  leaves: (
    <>
      <circle className={S1} cx={1290} cy={860} r={420} />
      <Leaf className={S2} at="translate(1150 930) rotate(-38) scale(1.25)" />
      <Leaf className={S3} at="translate(1230 930) rotate(-8) scale(1.6)" />
      <Leaf className={S2} at="translate(1330 930) rotate(24) scale(1.4)" />
      <Leaf className={S2} at="translate(60 940) rotate(20) scale(0.95)" />
      <Leaf className={S3} at="translate(10 940) rotate(-6) scale(1.15)" />
    </>
  ),
  bubbles: (
    <>
      <circle className={S1} cx={1240} cy={700} r={360} />
      <circle className={S2} cx={1370} cy={820} r={230} />
      <circle className={S3} cx={1080} cy={850} r={120} />
      <circle className={S1} cx={120} cy={850} r={210} />
      <circle className={S2} cx={300} cy={880} r={90} />
      <circle className={S2} cx={960} cy={560} r={44} />
      <circle className={S1} cx={1360} cy={190} r={96} />
    </>
  ),
  network: (
    <>
      <path
        className={L2}
        strokeWidth={3}
        d="M880 900L980 740L1130 800L1210 620L1380 690L1440 560M980 740L1040 560L1210 620L1270 420L1440 380M1130 800L1290 860L1380 690M1040 560L1270 420M0 760L130 700L240 820L390 780L470 900M130 700L170 900"
      />
      <path className={L3} strokeWidth={3} d="M1210 620L1290 860M130 700L390 780" />
      {[
        [980, 740, 16],
        [1130, 800, 24],
        [1210, 620, 30],
        [1380, 690, 18],
        [1040, 560, 14],
        [1270, 420, 22],
        [1290, 860, 16],
        [130, 700, 20],
        [240, 820, 14],
        [390, 780, 18],
      ].map(([x, y, r]) => (
        <circle key={`${String(x)}-${String(y)}`} className={S3} cx={x} cy={y} r={r} />
      ))}
    </>
  ),
  shapes: (
    <>
      {Array.from({ length: 48 }, (_, index) => {
        // Spread evenly over a grid and moved a little, the same way every time.
        const x = (index % 8) * 190 + ((index * 53) % 90) + 20;
        const y = Math.floor(index / 8) * 158 + ((index * 37) % 80) + 40;
        const className = [S2, S3, S1][index % 3];
        const turn = `translate(${String(x)} ${String(y)}) rotate(${String((index * 47) % 180)})`;
        return (
          <g key={index} transform={turn} className={className}>
            {index % 4 === 0 ? (
              <circle r={15} />
            ) : index % 4 === 1 ? (
              <rect x={-14} y={-14} width={28} height={28} rx={7} />
            ) : index % 4 === 2 ? (
              <path d="M0 -18L17 13H-17Z" strokeLinejoin="round" />
            ) : (
              <rect x={-24} y={-6} width={48} height={12} rx={6} />
            )}
          </g>
        );
      })}
    </>
  ),
};

/** The picture itself, as large as its frame. It says nothing, so screen readers skip it. */
export function Scene({
  background,
  className,
}: {
  background: ThemeBackground;
  className?: string;
}) {
  if (background === "none") return null;
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 1440 900"
      preserveAspectRatio="xMaxYMax slice"
      className={cn("block size-full bg-(--scene-0)", className)}
    >
      {SCENES[background]}
    </svg>
  );
}

/** The blur (V76), a little larger than the frame, as its edges fade. In a tile it is smaller. */
const BLUR: Record<ThemeBlur, { page: string; tile: string }> = {
  none: { page: "", tile: "" },
  soft: { page: "scale-105 blur-[14px]", tile: "scale-105 blur-[2px]" },
  strong: { page: "scale-125 blur-[48px]", tile: "scale-125 blur-[7px]" },
};

/** The picture with its blur: behind a page, or small in a tile of the settings. */
export function BlurredScene({
  background,
  blur,
  size,
}: {
  background: ThemeBackground;
  blur: ThemeBlur;
  size: "page" | "tile";
}) {
  if (background === "none") return null;
  return (
    <div className="size-full overflow-hidden bg-(--scene-0)">
      <Scene background={background} className={BLUR[blur][size]} />
    </div>
  );
}

/**
 * The picture behind the pages (V72), as chosen under "Darstellung". It stands still while the
 * page scrolls, takes no click and is not printed. Its frame has to be "relative isolate".
 */
export function Backdrop() {
  const { theme } = useTheme();
  if (theme.background === "none") return null;
  return (
    <div
      data-backdrop={theme.background}
      data-blur={theme.blur}
      className="pointer-events-none fixed inset-0 -z-10 print:hidden"
    >
      <BlurredScene background={theme.background} blur={theme.blur} size="page" />
    </div>
  );
}
