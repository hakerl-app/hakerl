import type { MailAddress } from "@hakerl/shared";
import { Controller, Get, HttpCode, Post } from "@nestjs/common";

import { Auth, type AuthContext, SessionOnly } from "../auth/auth.decorators.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { MailAddressService } from "./mail-address.service.js";

/**
 * The own address for tasks by e-mail (F6, spec 4.21). Only with a session: the
 * address lets anybody who knows it put tasks into the inbox, like a password.
 */
@SessionOnly()
@Controller("me/mail-address")
export class MailAddressController {
  constructor(
    private readonly addresses: MailAddressService,
    private readonly live: LiveEventsService,
  ) {}

  @Get()
  address(@Auth() auth: AuthContext): Promise<MailAddress> {
    return this.addresses.address(auth.user.id);
  }

  @Post("renew")
  @HttpCode(200)
  async renew(@Auth() auth: AuthContext): Promise<MailAddress> {
    const renewed = await this.addresses.renew(auth.user.id);
    // The other tabs and devices of the person show the new address.
    this.live.me(auth.user.id);
    return renewed;
  }
}
