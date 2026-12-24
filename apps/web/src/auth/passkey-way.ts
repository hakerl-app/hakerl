/** What a person knows the check of their device by; "passkey" where that is not known. */
export type PasskeyWay = "faceId" | "touchId" | "faceOrTouchId" | "android" | "hello" | "passkey";

/** The names of the devices themselves, for the words on the buttons (I13). */
export function passkeyWay({
  userAgent,
  maxTouchPoints,
  width,
  height,
}: {
  userAgent: string;
  maxTouchPoints: number;
  width: number;
  height: number;
}): PasskeyWay {
  if (userAgent.includes("iPhone")) {
    // An iPhone with a home button has a display of 16:9, every other one a longer display.
    return Math.max(width, height) / Math.min(width, height) > 2 ? "faceId" : "touchId";
  }
  // An iPad says it is a Mac, but no Mac has a touch display.
  if (userAgent.includes("iPad")) return "faceOrTouchId";
  if (userAgent.includes("Macintosh")) return maxTouchPoints > 1 ? "faceOrTouchId" : "touchId";
  if (userAgent.includes("Android")) return "android";
  if (userAgent.includes("Windows")) return "hello";
  return "passkey";
}

export const wayHere = (): PasskeyWay =>
  passkeyWay({
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints,
    width: window.screen.width,
    height: window.screen.height,
  });
