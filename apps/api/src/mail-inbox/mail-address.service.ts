import { randomInt } from "node:crypto";

import type { MailAddress } from "@hakerl/shared";
import { Injectable } from "@nestjs/common";

import { PrismaService } from "../database/prisma.service.js";
import { Prisma } from "../generated/prisma/client.js";
import { MailInboxSettingsService } from "./mail-inbox-settings.service.js";
import { personalAddress } from "./mail-text.js";

const KEY_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
const KEY_LENGTH = 12;
const ATTEMPTS = 5;

/** A new key for a personal address: 12 lower-case letters and digits, about 62 bits. */
export function newMailKey(): string {
  return Array.from({ length: KEY_LENGTH }, () =>
    KEY_ALPHABET.charAt(randomInt(KEY_ALPHABET.length)),
  ).join("");
}

const isTaken = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

/**
 * The own address for tasks by e-mail (F6, spec 4.21): the address of the mailbox with
 * a key that belongs to one person, `aufgaben+k3y8x2m4q7ab@firma.at`. The key is made when the
 * person first looks at the address; a new one makes the old address useless.
 */
@Injectable()
export class MailAddressService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: MailInboxSettingsService,
  ) {}

  /** The own address, or null while no mailbox is switched on. */
  async address(userId: string): Promise<MailAddress> {
    const mailbox = await this.settings.address();
    if (!mailbox) return { address: null };
    return { address: personalAddress(mailbox, await this.key(userId)) };
  }

  /** A new key: mails to the old address are dropped from now on. */
  async renew(userId: string): Promise<MailAddress> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        await this.prisma.user.update({ where: { id: userId }, data: { mailKey: newMailKey() } });
        break;
      } catch (error) {
        if (!isTaken(error) || attempt >= ATTEMPTS) throw error;
      }
    }
    return this.address(userId);
  }

  /** The key of a person, made on first use. Two tabs that ask at once get the same key. */
  private async key(userId: string): Promise<string> {
    for (let attempt = 1; ; attempt += 1) {
      const user = await this.prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: { mailKey: true },
      });
      if (user.mailKey) return user.mailKey;
      const key = newMailKey();
      try {
        const { count } = await this.prisma.user.updateMany({
          where: { id: userId, mailKey: null },
          data: { mailKey: key },
        });
        if (count === 1) return key;
      } catch (error) {
        if (!isTaken(error) || attempt >= ATTEMPTS) throw error;
      }
    }
  }
}
