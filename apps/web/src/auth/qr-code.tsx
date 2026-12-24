import qrcode from "qrcode-generator";

/**
 * A QR code as a picture of squares. Always dark on white with a quiet zone around it,
 * whatever the theme: that is what a camera reads best.
 *
 * @param label what the picture is, for screen readers; the content itself is given as text
 *   next to it by whoever shows the code
 */
export function QrCode({ value, label }: { value: string; label: string }) {
  const code = qrcode(0, "M");
  code.addData(value);
  code.make();
  const size = code.getModuleCount();
  const quiet = 4;
  const squares: string[] = [];
  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column < size; column += 1) {
      if (code.isDark(row, column)) {
        squares.push(`M${String(column + quiet)} ${String(row + quiet)}h1v1h-1z`);
      }
    }
  }
  const whole = size + 2 * quiet;
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${String(whole)} ${String(whole)}`}
      className="size-48 max-w-full rounded-lg"
      shapeRendering="crispEdges"
    >
      <rect width={whole} height={whole} fill="#ffffff" />
      <path d={squares.join("")} fill="#000000" />
    </svg>
  );
}
