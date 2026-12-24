/**
 * The password of the sign-in that just happened, kept for one step (V14). Who signs in with a
 * temporary password has to replace it at once, and the API asks for the old one again: the
 * page sends it along instead of asking a second time.
 *
 * It lives in the memory of the page only: never in localStorage or sessionStorage. It belongs
 * to the account it was typed for and is given out for that account only. It is gone after a
 * reload, after the change, after signing out, when the session ends, and at once for a
 * sign-in that needs no change.
 */
let held: { email: string; password: string } | null = null;

export function holdSignInPassword(password: string, email: string): void {
  held = { email: email.trim().toLowerCase(), password };
}

/** The held password, if it was typed for this account. */
export function heldSignInPassword(email: string): string | null {
  return held?.email === email.trim().toLowerCase() ? held.password : null;
}

export function forgetSignInPassword(): void {
  held = null;
}
