import { parseArgs } from "node:util";

import { z, ZodError } from "zod";

import type { TwoFactorService } from "./auth/two-factor.service.js";
import { ApiError } from "./common/api-error.js";
import type { DataExportService } from "./privacy/data-export.service.js";
import type { MailTestService } from "./system/mail-test.service.js";
import { generateTemporaryPassword } from "./users/temporary-password.js";
import type { UsersService } from "./users/users.service.js";

export interface CliIo {
  out: (line: string) => void;
  err: (line: string) => void;
}

export interface CliServices {
  users: Pick<UsersService, "create">;
  twoFactor: Pick<TwoFactorService, "resetByEmail">;
  mailTest: Pick<MailTestService, "send">;
  dataExport: Pick<DataExportService, "exportByEmail">;
}

// What the commands say is German, like the interface and the guides in docs/ (V7).
const USAGE = `Aufruf: pnpm cli <Befehl> [Optionen]

Befehle:
  admin:create --email <Adresse> --name "<Vor- und Nachname>"
      Legt einen Admin an. Zeigt einmal ein vorläufiges Passwort;
      es muss bei der ersten Anmeldung geändert werden.
  two-factor:reset --email <Adresse>
      Nimmt einem Konto die Zwei-Faktor-Anmeldung und meldet es überall ab,
      für jemanden, der Handy und Wiederherstellungscodes verloren hat.
      Das Passwort bleibt.
  mail:test <Adresse>
      Sendet eine Test-E-Mail über den E-Mail-Server aus Einstellungen → System.
  user:data-export --email <Adresse>
      Gibt die Auskunft über die Daten eines Kontos als JSON aus, auch für ein
      gesperrtes Konto. Zum Speichern in eine Datei umleiten.`;

/** Names of the fields of an account, for a message about one of them. */
const FIELDS: Record<string, string> = {
  email: "E-Mail-Adresse",
  name: "Name",
  password: "Passwort",
};

/** What the server says in English, said in German for the known cases. */
const API_ERRORS: Record<string, string> = {
  EMAIL_TAKEN: "Es gibt schon ein Konto mit dieser E-Mail-Adresse.",
  MAIL_NOT_SET_UP:
    "Es ist noch kein E-Mail-Server eingerichtet. Das macht ein Admin unter Einstellungen → System.",
  MAIL_PASSWORD_UNREADABLE:
    "Das gespeicherte Passwort des E-Mail-Servers ist nicht lesbar, weil sich APP_SECRET geändert hat. Ein Admin gibt es unter Einstellungen → System neu ein.",
};

/** The options could not be read, e.g. an option the command does not know. */
function optionError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const option = /'(-[^' ]+)/.exec(message)?.[1];
  const code = (error as { code?: unknown }).code;
  if (code === "ERR_PARSE_ARGS_UNKNOWN_OPTION" && option) return `Unbekannte Option: ${option}`;
  if (code === "ERR_PARSE_ARGS_INVALID_OPTION_VALUE" && option) {
    return `Bei ${option} fehlt der Wert.`;
  }
  return `Die Optionen sind nicht lesbar: ${message}`;
}

/** Runs one CLI command and returns the process exit code. */
export async function runCli(argv: string[], services: CliServices, io: CliIo): Promise<number> {
  const [command, ...rest] = argv;

  if (command === "admin:create") {
    let options: { email?: string; name?: string };
    try {
      options = parseArgs({
        args: rest,
        options: { email: { type: "string" }, name: { type: "string" } },
      }).values;
    } catch (error) {
      io.err(optionError(error));
      io.err(USAGE);
      return 1;
    }
    if (!options.email || !options.name) {
      io.err("admin:create braucht --email und --name.");
      io.err(USAGE);
      return 1;
    }

    const password = generateTemporaryPassword();
    try {
      const user = await services.users.create({
        email: options.email,
        name: options.name,
        password,
        role: "ADMIN",
        mustChangePassword: true,
      });
      io.out(`Admin angelegt: ${user.name} <${user.email}>`);
      io.out(`Vorläufiges Passwort: ${password}`);
      io.out(
        "Das Passwort wird nur dieses eine Mal gezeigt. Bei der ersten Anmeldung muss es geändert werden.",
      );
      return 0;
    } catch (error) {
      if (error instanceof ZodError) {
        for (const issue of error.issues) {
          const field = issue.path.map(String).join(".");
          io.err(`Die Angabe „${FIELDS[field] ?? field}“ ist ungültig.`);
        }
        return 1;
      }
      if (error instanceof ApiError) {
        const { code } = error.getResponse() as { code?: string };
        io.err((code === undefined ? undefined : API_ERRORS[code]) ?? error.message);
        return 1;
      }
      throw error;
    }
  }

  if (command === "two-factor:reset") {
    let options: { email?: string };
    try {
      options = parseArgs({ args: rest, options: { email: { type: "string" } } }).values;
    } catch (error) {
      io.err(optionError(error));
      io.err(USAGE);
      return 1;
    }
    if (!options.email) {
      io.err("two-factor:reset braucht --email.");
      io.err(USAGE);
      return 1;
    }
    const user = await services.twoFactor.resetByEmail(options.email);
    if (!user) {
      io.err(`Kein Konto mit der Adresse ${options.email}.`);
      return 1;
    }
    io.out(`Zwei-Faktor-Anmeldung entfernt: ${user.name} <${user.email}>`);
    io.out("Das Konto ist überall abgemeldet. Das Passwort allein öffnet es wieder;");
    io.out(
      "wo die Zwei-Faktor-Anmeldung Pflicht ist, richtet die nächste Anmeldung eine neue ein.",
    );
    return 0;
  }

  if (command === "mail:test") {
    const [to, ...more] = rest;
    if (!to || more.length > 0 || !z.email().safeParse(to).success) {
      io.err("mail:test braucht genau eine gültige E-Mail-Adresse.");
      io.err(USAGE);
      return 1;
    }
    try {
      await services.mailTest.send(to);
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      const { code, reason } = error.getResponse() as { code?: string; reason?: string };
      io.err(
        code === "MAIL_TEST_FAILED"
          ? `Die Test-E-Mail ging nicht hinaus (${reason ?? "unbekannter Grund"}). Stimmen Server, Port, Verschlüsselung und Anmeldung?`
          : ((code === undefined ? undefined : API_ERRORS[code]) ?? error.message),
      );
      return 1;
    }
    io.out(`Test-E-Mail an ${to} gesendet. Sie sollte in wenigen Minuten ankommen.`);
    return 0;
  }

  if (command === "user:data-export") {
    let options: { email?: string };
    try {
      options = parseArgs({ args: rest, options: { email: { type: "string" } } }).values;
    } catch (error) {
      io.err(optionError(error));
      io.err(USAGE);
      return 1;
    }
    if (!options.email) {
      io.err("user:data-export braucht --email.");
      io.err(USAGE);
      return 1;
    }
    const data = await services.dataExport.exportByEmail(options.email);
    if (!data) {
      io.err(`Kein Konto mit der Adresse ${options.email}.`);
      return 1;
    }
    // Only the file goes to the standard output, so that it can be sent into a file.
    io.out(JSON.stringify(data, null, 2));
    return 0;
  }

  io.err(command ? `Unbekannter Befehl: ${command}` : "Kein Befehl angegeben.");
  io.err(USAGE);
  return 1;
}
