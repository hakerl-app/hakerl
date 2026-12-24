/**
 * What this browser remembers about passkeys (I13): that it has used one, so that the login
 * page puts that way first, and whom it has asked already. No secret stands here.
 */
const USED = "hakerl:passkey-used:v1";
const ASKED = "hakerl:passkey-asked:v1";

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Blocked storage: then the page asks again the next time.
  }
}

export const passkeyUsedHere = (): boolean => read(USED) === "1";
export function rememberPasskeyUsed(): void {
  write(USED, "1");
}

const asked = (): string[] => (read(ASKED) ?? "").split(" ").filter(Boolean);
export const passkeyAsked = (userId: string): boolean => asked().includes(userId);
export function rememberPasskeyAsked(userId: string): void {
  // The last few people of a shared device are enough.
  write(ASKED, [...asked().filter((id) => id !== userId), userId].slice(-20).join(" "));
}

/** How long after a sign-in the password stays for the offer. */
const HELD_MS = 10 * 60_000;
let held: { email: string; password: string; until: number } | null = null;

/**
 * Keeps the password just typed for the offer that follows the sign-in ("Nächstes Mal mit
 * Face ID anmelden?"): the server asks for it before it takes a passkey. In the memory of the
 * page only, for the account it was typed for, until the offer is answered, and ten minutes
 * at the most.
 */
export function holdForOffer(password: string, email: string): void {
  held = { password, email: email.trim().toLowerCase(), until: Date.now() + HELD_MS };
}
export function heldForOffer(email: string): string | null {
  if (held && held.until <= Date.now()) held = null;
  return held?.email === email.trim().toLowerCase() ? held.password : null;
}
export function forgetForOffer(): void {
  held = null;
}
