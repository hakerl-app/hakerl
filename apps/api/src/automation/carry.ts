import {
  AUTOMATION_ACTIONS_MAX,
  type AutomationAction,
  automationActionsSchema,
  RULE_ACTIONS_MAX,
  type RuleTrigger,
  ruleTriggerSchema,
  type TemplateAction,
  type TemplateTrigger,
} from "@hakerl/shared";

import type { Prisma } from "../generated/prisma/client.js";

// Buttons (E4) and rules (E3) carried into another project: a copy (C5), a project template
// (E2) and a project made from one (plan step 10). A column goes by its place,
// a person only where the new project has them, a label only while it is there. An action whose
// column, person or label does not come along is left out; a button or rule left without any
// action, and a rule whose trigger names what does not come along, is left out as a whole.
// The form never comes along.

const stepsSchema = automationActionsSchema(AUTOMATION_ACTIONS_MAX);
const ruleActionsSchema = automationActionsSchema(RULE_ACTIONS_MAX);

/** The steps of a button as stored; none for a row the schema does not know any more. */
export function storedSteps(value: Prisma.JsonValue): AutomationAction[] {
  const parsed = stepsSchema.safeParse(value);
  return parsed.success ? parsed.data : [];
}

/** The actions of a rule as stored; none for a row the schema does not know any more. */
export function storedActions(value: Prisma.JsonValue): AutomationAction[] {
  const parsed = ruleActionsSchema.safeParse(value);
  return parsed.success ? parsed.data : [];
}

/** The trigger of a rule as stored; null for a row the schema does not know any more. */
export function storedTrigger(value: Prisma.JsonValue): RuleTrigger | null {
  const parsed = ruleTriggerSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** What comes along into the new project. */
export interface Carry<Column> {
  /** The column of the new project for one of the original; undefined: none. */
  readonly column: (id: string) => Column | undefined;
  /** Whether a person comes along. */
  readonly person: (id: string) => boolean;
  /** Whether a label comes along. */
  readonly label: (id: string) => boolean;
}

/** Actions for another project: those whose column, person and label come along. */
export function carryActions(
  actions: readonly AutomationAction[],
  carry: Carry<string>,
): AutomationAction[] {
  return actions.flatMap((action): AutomationAction[] => {
    switch (action.kind) {
      case "ASSIGN":
        return carry.person(action.userId) ? [action] : [];
      case "ADD_LABEL":
      case "REMOVE_LABEL":
        return carry.label(action.labelId) ? [action] : [];
      case "MOVE_TO_COLUMN": {
        const columnId = carry.column(action.columnId);
        return columnId === undefined ? [] : [{ kind: action.kind, columnId }];
      }
      default:
        return [action];
    }
  });
}

/** The trigger for another project; null when what it names does not come along. */
export function carryTrigger(trigger: RuleTrigger, carry: Carry<string>): RuleTrigger | null {
  switch (trigger.kind) {
    case "LABEL_ADDED":
      return carry.label(trigger.labelId) ? trigger : null;
    case "ASSIGNED":
      return trigger.userId === null || carry.person(trigger.userId) ? trigger : null;
    case "MOVED_TO_COLUMN": {
      const columnId = carry.column(trigger.columnId);
      return columnId === undefined ? null : { kind: trigger.kind, columnId };
    }
    case "UNCHANGED":
    case "WEEKLY": {
      if (trigger.columnId === null) return trigger;
      const columnId = carry.column(trigger.columnId);
      return columnId === undefined ? null : { ...trigger, columnId };
    }
    default:
      return trigger;
  }
}

/** Actions for a template: columns by place, no person. */
export function templateActions(
  actions: readonly AutomationAction[],
  carry: Carry<number>,
): TemplateAction[] {
  return actions.flatMap((action): TemplateAction[] => {
    switch (action.kind) {
      case "ASSIGN":
        return [];
      case "ADD_LABEL":
      case "REMOVE_LABEL":
        return carry.label(action.labelId) ? [action] : [];
      case "MOVE_TO_COLUMN": {
        const column = carry.column(action.columnId);
        return column === undefined ? [] : [{ kind: action.kind, column }];
      }
      default:
        return [action];
    }
  });
}

/** The trigger for a template; null when it names a person or what does not come along. */
export function templateTrigger(
  trigger: RuleTrigger,
  carry: Carry<number>,
): TemplateTrigger | null {
  switch (trigger.kind) {
    case "LABEL_ADDED":
      return carry.label(trigger.labelId) ? trigger : null;
    case "ASSIGNED":
      return trigger.userId === null ? { kind: trigger.kind, userId: null } : null;
    case "MOVED_TO_COLUMN": {
      const column = carry.column(trigger.columnId);
      return column === undefined ? null : { kind: trigger.kind, column };
    }
    case "UNCHANGED":
    case "WEEKLY": {
      const { columnId, ...rest } = trigger;
      if (columnId === null) return { ...rest, column: null };
      const column = carry.column(columnId);
      return column === undefined ? null : { ...rest, column };
    }
    default:
      return trigger;
  }
}

/** Actions of a template for the new project: columns by place, labels still there. */
export function actionsFromTemplate(
  actions: readonly TemplateAction[],
  columnIds: readonly string[],
  label: (id: string) => boolean,
): AutomationAction[] {
  return actions.flatMap((action): AutomationAction[] => {
    switch (action.kind) {
      case "ADD_LABEL":
      case "REMOVE_LABEL":
        return label(action.labelId) ? [action] : [];
      case "MOVE_TO_COLUMN": {
        const columnId = columnIds[action.column];
        return columnId === undefined ? [] : [{ kind: action.kind, columnId }];
      }
      default:
        return [action];
    }
  });
}

/** The trigger of a template for the new project; null for a label that is gone. */
export function triggerFromTemplate(
  trigger: TemplateTrigger,
  columnIds: readonly string[],
  label: (id: string) => boolean,
): RuleTrigger | null {
  switch (trigger.kind) {
    case "LABEL_ADDED":
      return label(trigger.labelId) ? trigger : null;
    case "MOVED_TO_COLUMN": {
      const columnId = columnIds[trigger.column];
      return columnId === undefined ? null : { kind: trigger.kind, columnId };
    }
    case "UNCHANGED":
    case "WEEKLY": {
      const { column, ...rest } = trigger;
      if (column === null) return { ...rest, columnId: null };
      const columnId = columnIds[column];
      return columnId === undefined ? null : { ...rest, columnId };
    }
    default:
      return trigger;
  }
}
