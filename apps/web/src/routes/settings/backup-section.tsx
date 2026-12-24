import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { CopyButton } from "@/components/copy-button";
import { FormError } from "@/components/form-error";
import { useBackupInfo } from "@/system/update-queries";
import { formatBytes } from "@/tasks/format-bytes";

import { Badge, Group, GroupRow, Section } from "./section";

/** What helps on the server; docs/SICHERUNG.md, section 2. */
const COMMANDS = {
  NEVER:
    "cp /opt/hakerl/deploy/systemd/hakerl-backup.service /opt/hakerl/deploy/systemd/hakerl-backup.timer /etc/systemd/system/ && systemctl daemon-reload && systemctl enable --now hakerl-backup.timer && systemctl start hakerl-backup.service",
  FAILED: "journalctl -u hakerl-backup -n 30 --no-pager",
  OLD: "systemctl list-timers hakerl-backup.timer --no-pager",
} as const;

/**
 * Einstellungen → System, "Sicherung" (I11): when the last good backup was, and what to do when
 * there is none, it is too old or the last run failed. The backup itself runs on the server.
 */
export function BackupSection() {
  const { t, i18n } = useTranslation();
  const query = useBackupInfo();
  const info = query.data;
  if (query.isError) {
    return (
      <Section title={t("settings.system.backup.title")}>
        <FormError message={errorMessage(t, query.error)} />
      </Section>
    );
  }
  if (!info) return null;
  const at = (instant: string) =>
    new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "short" }).format(
      new Date(instant),
    );
  const good =
    info.goodAt === null
      ? t("settings.system.backup.none")
      : info.goodBytes === null
        ? t("settings.system.backup.good", { time: at(info.goodAt) })
        : t("settings.system.backup.goodSize", {
            time: at(info.goodAt),
            size: formatBytes(info.goodBytes, i18n.language),
          });
  const command = info.state === "OK" ? null : COMMANDS[info.state];
  return (
    <Section title={t("settings.system.backup.title")}>
      {info.state === "NEVER" ? null : (
        <Group>
          <GroupRow>
            <p className="flex min-w-0 flex-1 flex-wrap items-center gap-2 font-medium">
              {good}
              <Badge tone={info.state === "OK" ? "neutral" : "danger"}>
                {t(`settings.system.backup.badge.${info.state}`)}
              </Badge>
            </p>
          </GroupRow>
        </Group>
      )}
      {command === null ? null : (
        <div className="flex flex-col gap-2">
          <p className="text-muted-foreground">
            {info.state === "FAILED"
              ? t("settings.system.backup.FAILED", { time: at(info.ranAt ?? "") })
              : info.state === "OLD"
                ? t("settings.system.backup.OLD")
                : t("settings.system.backup.never")}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 rounded-lg border bg-card p-3 font-mono text-sm break-words">
              {command}
            </code>
            <CopyButton value={command} what={t("settings.system.backup.command")} />
          </div>
        </div>
      )}
    </Section>
  );
}
