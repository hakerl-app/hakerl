import { Module } from "@nestjs/common";

import { AiModule } from "./ai/ai.module.js";
import { AuditModule } from "./audit/audit.module.js";
import { AutomationModule } from "./automation/automation.module.js";
import { ChannelsModule } from "./channels/channels.module.js";
import { AttachmentsModule } from "./attachments/attachments.module.js";
import { AuthModule } from "./auth/auth.module.js";
import { CalendarModule } from "./calendar/calendar.module.js";
import { PasskeysModule } from "./passkeys/passkeys.module.js";
import { ExternalCalendarsModule } from "./external-calendars/external-calendars.module.js";
import { ColumnsModule } from "./columns/columns.module.js";
import { FieldsModule } from "./fields/fields.module.js";
import { ApprovalsModule } from "./approvals/approvals.module.js";
import { CommentsModule } from "./comments/comments.module.js";
import { ConfigModule } from "./config/config.module.js";
import { CustomersModule } from "./customers/customers.module.js";
import { DatabaseModule } from "./database/database.module.js";
import { ExportModule } from "./export/export.module.js";
import { FoldersModule } from "./folders/folders.module.js";
import { HealthModule } from "./health/health.module.js";
import { ImportModule } from "./import/import.module.js";
import { PrivacyModule } from "./privacy/privacy.module.js";
import { LiveModule } from "./live/live.module.js";
import { MailInboxModule } from "./mail-inbox/mail-inbox.module.js";
import { MicrosoftModule } from "./microsoft/microsoft.module.js";
import { MyDayModule } from "./my-day/my-day.module.js";
import { NotesModule } from "./notes/notes.module.js";
import { NotificationsModule } from "./notifications/notifications.module.js";
import { ProjectsModule } from "./projects/projects.module.js";
import { QueueModule } from "./queue/queue.module.js";
import { RemindersModule } from "./reminders/reminders.module.js";
import { ReportsModule } from "./reports/reports.module.js";
import { SavedFiltersModule } from "./saved-filters/saved-filters.module.js";
import { SearchModule } from "./search/search.module.js";
import { TasksModule } from "./tasks/tasks.module.js";
import { TeamsModule } from "./teams/teams.module.js";
import { TemplatesModule } from "./templates/templates.module.js";
import { TrashModule } from "./trash/trash.module.js";
import { UsersModule } from "./users/users.module.js";
import { ViewsModule } from "./views/views.module.js";
import { SystemModule } from "./system/system.module.js";
import { PushModule } from "./push/push.module.js";
import { WebhooksModule } from "./webhooks/webhooks.module.js";

@Module({
  imports: [
    ConfigModule,
    DatabaseModule,
    QueueModule,
    AuthModule,
    MicrosoftModule,
    AuditModule,
    HealthModule,
    LiveModule,
    UsersModule,
    TeamsModule,
    CustomersModule,
    ProjectsModule,
    TasksModule,
    AttachmentsModule,
    MailInboxModule,
    ApprovalsModule,
    CommentsModule,
    AutomationModule,
    TrashModule,
    RemindersModule,
    NotesModule,
    NotificationsModule,
    ViewsModule,
    ReportsModule,
    ExportModule,
    MyDayModule,
    FoldersModule,
    SavedFiltersModule,
    TemplatesModule,
    SearchModule,
    ColumnsModule,
    FieldsModule,
    AiModule,
    ChannelsModule,
    SystemModule,
    PushModule,
    CalendarModule,
    ExternalCalendarsModule,
    PasskeysModule,
    WebhooksModule,
    ImportModule,
    PrivacyModule,
  ],
})
export class AppModule {}
