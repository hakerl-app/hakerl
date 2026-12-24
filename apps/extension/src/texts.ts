/**
 * The words of the extension (F7): German first, English prepared, as in the app. The browser's
 * language picks one; every other language gets German.
 */
const de = {
  extName: "Hakerl",
  extDescription: "Speichert die offene Seite als Aufgabe in Hakerl.",
  actionTitle: "In Hakerl speichern",
  commandDescription: "Das Fenster „In Hakerl speichern“ öffnen",
  menuSave: "In Hakerl speichern",

  popupHeading: "In Hakerl speichern",
  notSetUp: "Die Erweiterung ist noch nicht eingerichtet.",
  setUp: "Einrichten",
  settings: "Einstellungen",
  title: "Titel",
  note: "Notiz",
  noteHint:
    "Markierter Text kommt von selbst hierher. Die Adresse der Seite steht danach in der Beschreibung.",
  target: "Ziel",
  inbox: "Meine Aufgaben",
  lists: "Listen",
  projects: "Projekte",
  create: "Anlegen",
  creating: "Wird angelegt …",
  saved: "Gespeichert.",
  open: "In Hakerl öffnen",
  titleRequired: "Gib einen Titel ein.",
  loading: "Lädt …",

  optionsHeading: "Hakerl: Einstellungen der Erweiterung",
  optionsIntro:
    "Die Erweiterung legt Aufgaben mit einem Zugriffstoken an. Sie sendet nur an die Adresse unten und fragt dafür einmal nach der Berechtigung.",
  address: "Adresse von Hakerl",
  addressHint: "Die Adresse, unter der du Hakerl öffnest, z. B. https://hakerl.example.at.",
  token: "Zugriffstoken",
  tokenHint:
    "In Hakerl unter Einstellungen → Sicherheit → Zugriffstokens erzeugen, mit „Lesen und schreiben“.",
  tokenStored: "Gespeichert. Leer lassen, um es zu behalten.",
  saveAndCheck: "Speichern und prüfen",
  checking: "Wird geprüft …",
  connected: "Verbunden als {name} ({email}).",
  disconnect: "Trennen",
  disconnected: "Getrennt. Token und Berechtigung sind entfernt.",
  insecure:
    "Ohne HTTPS geht das Token offen durchs Netz. Verwende das nur in einem eigenen, geschützten Netz.",
  shortcut: "Tastenkürzel: Alt+Umschalt+H öffnet das Fenster zum Speichern.",

  invalidAddress:
    "Gib eine Adresse mit https:// (oder http://) ein, z. B. https://hakerl.example.at.",
  tokenRequired: "Gib das Zugriffstoken ein.",
  permissionDenied:
    "Ohne die Berechtigung für diese Adresse kann die Erweiterung nichts an Hakerl senden.",
  errorToken:
    "Das Token gilt nicht oder nicht mehr. Erzeuge in Hakerl ein neues und trag es in den Einstellungen der Erweiterung ein.",
  errorReadOnly: "Das Token darf nur lesen. Erzeuge in Hakerl eines mit „Lesen und schreiben“.",
  errorHttps: "Hakerl nimmt Zugriffstokens nur über HTTPS an. Trag die Adresse mit https:// ein.",
  errorAccount:
    "Melde dich zuerst in Hakerl an und schließ dort die Einrichtung ab (neues Passwort oder zweiter Faktor).",
  errorRateLimited: "Zu viele Anfragen mit diesem Token. Versuch es in einer Minute noch einmal.",
  errorOffline: "Keine Verbindung zu Hakerl. Prüfe die Adresse und das Netz.",
  errorTarget:
    "Dieses Ziel gibt es nicht mehr, oder du darfst dort nichts anlegen. Wähle ein anderes.",
  errorNotHakerl: "Unter dieser Adresse antwortet kein Hakerl.",
  errorServer: "Hakerl hat die Aufgabe nicht angelegt (Fehler {status}).",
} as const;

export type TextKey = keyof typeof de;

const en: Record<TextKey, string> = {
  extName: "Hakerl",
  extDescription: "Saves the open page as a task in Hakerl.",
  actionTitle: "Save in Hakerl",
  commandDescription: "Open the window “Save in Hakerl”",
  menuSave: "Save in Hakerl",

  popupHeading: "Save in Hakerl",
  notSetUp: "The extension is not set up yet.",
  setUp: "Set up",
  settings: "Settings",
  title: "Title",
  note: "Note",
  noteHint:
    "Selected text comes here by itself. The address of the page follows in the description.",
  target: "Where",
  inbox: "Inbox",
  lists: "Lists",
  projects: "Projects",
  create: "Create",
  creating: "Creating …",
  saved: "Saved.",
  open: "Open in Hakerl",
  titleRequired: "Enter a title.",
  loading: "Loading …",

  optionsHeading: "Hakerl: settings of the extension",
  optionsIntro:
    "The extension creates tasks with an access token. It sends only to the address below and asks once for the permission to do so.",
  address: "Address of Hakerl",
  addressHint: "The address you open Hakerl at, e.g. https://hakerl.example.at.",
  token: "Access token",
  tokenHint:
    "Create one in Hakerl under Settings → Security → Access tokens, with “Read and write”.",
  tokenStored: "Saved. Leave empty to keep it.",
  saveAndCheck: "Save and check",
  checking: "Checking …",
  connected: "Connected as {name} ({email}).",
  disconnect: "Disconnect",
  disconnected: "Disconnected. Token and permission are removed.",
  insecure:
    "Without HTTPS the token travels openly. Use this only in a protected network of your own.",
  shortcut: "Shortcut: Alt+Shift+H opens the window to save.",

  invalidAddress: "Enter an address with https:// (or http://), e.g. https://hakerl.example.at.",
  tokenRequired: "Enter the access token.",
  permissionDenied: "Without the permission for this address the extension cannot send to Hakerl.",
  errorToken:
    "The token is not valid (any more). Create a new one in Hakerl and enter it in the settings of the extension.",
  errorReadOnly: "The token may only read. Create one in Hakerl with “Read and write”.",
  errorHttps: "Hakerl takes access tokens only over HTTPS. Enter the address with https://.",
  errorAccount:
    "Sign in to Hakerl first and finish the setup there (new password or second factor).",
  errorRateLimited: "Too many requests with this token. Try again in a minute.",
  errorOffline: "No connection to Hakerl. Check the address and the network.",
  errorTarget:
    "This place does not exist any more, or you may not create tasks there. Choose another.",
  errorNotHakerl: "No Hakerl answers at this address.",
  errorServer: "Hakerl did not create the task (error {status}).",
};

export const TEXTS = { de, en } as const;
export type Language = keyof typeof TEXTS;

/** German unless the browser speaks English. */
export function languageOf(uiLanguage: string): Language {
  return uiLanguage.toLowerCase().startsWith("en") ? "en" : "de";
}

/** A text with its {placeholders} filled in. */
export function text(
  language: Language,
  key: TextKey,
  values: Readonly<Record<string, string | number>> = {},
): string {
  return TEXTS[language][key].replace(/\{(\w+)\}/g, (whole, name: string) =>
    name in values ? String(values[name]) : whole,
  );
}

/** The texts in the language of the browser. */
export function browserText(
  key: TextKey,
  values?: Readonly<Record<string, string | number>>,
): string {
  return text(languageOf(chrome.i18n.getUILanguage()), key, values);
}
