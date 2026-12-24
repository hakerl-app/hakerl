import {
  type AddToMyDayRequest,
  addToMyDayRequestSchema,
  type MyDayInfo,
  type OrderMyDayRequest,
  orderMyDayRequestSchema,
  type PlanMyDayRequest,
  planMyDayRequestSchema,
  type ScheduleTaskRequest,
  scheduleTaskSchema,
} from "@hakerl/shared";
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
} from "@nestjs/common";

import { Auth, type AuthContext } from "../auth/auth.decorators.js";
import { MyDayService } from "./my-day.service.js";

/**
 * "Mein Tag" (B1): the signed-in user's own list for today. There is no id of a list in the
 * address, so nobody can ask for somebody else's. Every answer is the whole list.
 */
@Controller("my-day")
export class MyDayController {
  constructor(private readonly myDay: MyDayService) {}

  @Get()
  get(@Auth() auth: AuthContext): Promise<MyDayInfo> {
    return this.myDay.get(auth.user);
  }

  @Post()
  @HttpCode(200)
  add(
    @Auth() auth: AuthContext,
    @Body({ schema: addToMyDayRequestSchema }) body: AddToMyDayRequest,
  ): Promise<MyDayInfo> {
    return this.myDay.add(auth.user, body.taskId);
  }

  @Put("order")
  order(
    @Auth() auth: AuthContext,
    @Body({ schema: orderMyDayRequestSchema }) body: OrderMyDayRequest,
  ): Promise<MyDayInfo> {
    return this.myDay.order(auth.user, body.taskIds);
  }

  /** Takes over a plan for today (K4): these tasks first, in this order. */
  @Put("plan")
  plan(
    @Auth() auth: AuthContext,
    @Body({ schema: planMyDayRequestSchema }) body: PlanMyDayRequest,
  ): Promise<MyDayInfo> {
    return this.myDay.plan(auth.user, body.taskIds);
  }

  /** When today a task is planned, and for how long (B14). */
  @Put(":taskId/time")
  schedule(
    @Auth() auth: AuthContext,
    @Param("taskId", ParseUUIDPipe) taskId: string,
    @Body({ schema: scheduleTaskSchema }) body: ScheduleTaskRequest,
  ): Promise<MyDayInfo> {
    return this.myDay.schedule(auth.user, taskId, body);
  }

  @Delete(":taskId/time")
  unschedule(
    @Auth() auth: AuthContext,
    @Param("taskId", ParseUUIDPipe) taskId: string,
  ): Promise<MyDayInfo> {
    return this.myDay.schedule(auth.user, taskId, null);
  }

  @Delete(":taskId")
  remove(
    @Auth() auth: AuthContext,
    @Param("taskId", ParseUUIDPipe) taskId: string,
  ): Promise<MyDayInfo> {
    return this.myDay.remove(auth.user, taskId);
  }
}
