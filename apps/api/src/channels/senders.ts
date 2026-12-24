/**
 * The ways out beside the app (D4, D5, D10): e-mail, push messages and the Teams channel of a
 * project. Each is an abstract class used as the token for dependency injection, like AiClient:
 * the real classes talk to a mail server, a push service or a Teams workflow; tests put fakes in
 * their place, and DELIVERY_STUB=1 puts stand-ins there that send nothing.
 */

/** One e-mail, ready to go. */
export interface MailMessage {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly html: string;
}

/** One device of a user, as its push service gave it to the browser. */
export interface PushTarget {
  readonly endpoint: string;
  readonly keys: { readonly p256dh: string; readonly auth: string };
}

/** What a push message shows, and where a click leads. */
export interface PushMessage {
  readonly title: string;
  readonly body: string;
  /** A path in Hakerl, e.g. "/tasks/…?notification=…": the device opens it on its origin. */
  readonly url: string;
  readonly notificationId: string;
  /** Messages with the same tag replace each other on the device. */
  readonly tag: string;
}

/**
 * How a push message went: delivered to the push service, or the device is gone (the service
 * answered 404 or 410) and its sign-up is to be deleted.
 */
export type PushOutcome = "sent" | "gone";

/**
 * Thrown by a sender whose channel the admin has not set up. The delivery is then left out
 * (SKIPPED), not tried again: it would fail in the same way every time.
 */
export class ChannelNotSetUpError extends Error {
  constructor(channel: string) {
    super(`The channel ${channel} is not set up`);
    this.name = "ChannelNotSetUpError";
  }
}

/** Nothing to send to: the delivery is left out (SKIPPED) with this reason. */
export class NothingToSendTo extends Error {
  constructor(readonly reason: string) {
    super(reason);
    this.name = "NothingToSendTo";
  }
}

/**
 * Thrown by a sender when sending failed for a reason it can name without content, address or
 * secret, e.g. "SMTP 550" or "timeout". The reason goes to the log and to `last_error`. Any
 * other error is recorded by its name only.
 */
export class SendFailure extends Error {
  /**
   * @param final true when trying again cannot help (e.g. the Teams workflow refused the
   *   message with a 4xx): the delivery is given up at once
   */
  constructor(
    readonly reason: string,
    readonly final = false,
  ) {
    super(reason);
    this.name = "SendFailure";
  }
}

export abstract class Mailer {
  /** Sends one mail. Throws when it could not be handed to the mail server. */
  abstract send(message: MailMessage): Promise<void>;
}

export abstract class PushSender {
  /** Sends one push message to one device. Throws on any failure but a device that is gone. */
  abstract send(target: PushTarget, message: PushMessage): Promise<PushOutcome>;
}

export abstract class TeamsSender {
  /** Posts one Adaptive Card to the webhook of a Teams workflow. Throws on failure. */
  abstract post(webhookUrl: string, card: object): Promise<void>;
}
