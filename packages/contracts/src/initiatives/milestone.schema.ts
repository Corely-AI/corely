import { z } from "zod";
import { CreateEmployeeTaskSchema, EmployeeTaskSchema } from "../tasks/task.schema";
import {
  INITIATIVES_LIMITS,
  InitiativesExpectedVersionSchema,
  InitiativesLocalDateSchema,
} from "./common.schema";

const milestoneFields = {
  name: z.string().trim().min(1).max(INITIATIVES_LIMITS.nameMax),
  targetDate: InitiativesLocalDateSchema.nullable(),
};
const version = InitiativesExpectedVersionSchema;

/** Part of the initiative record; the array order is the milestone order. */
export const MilestoneSchema = z
  .object({
    id: z.string().uuid(),
    ...milestoneFields,
    /** `null` while the milestone is open. */
    reachedAt: z.string().datetime().nullable(),
  })
  .strict();

/** Every milestone command names the initiative version it was based on. */
export const CreateMilestoneSchema = z
  .object({ version, ...milestoneFields, targetDate: milestoneFields.targetDate.default(null) })
  .strict();
export const UpdateMilestoneSchema = z.object({ version, ...milestoneFields }).strict();
/** All milestone ids of the initiative in their new order. */
export const OrderMilestonesSchema = z
  .object({
    version,
    milestoneIds: z.array(z.string().uuid()).max(INITIATIVES_LIMITS.milestonesPerInitiative),
  })
  .strict();

/** The stored link: references only. Title, status, assignee and due date stay in Tasks. */
export const MilestoneTaskLinkSchema = z
  .object({
    initiativeId: z.string().uuid(),
    milestoneId: z.string().uuid(),
    taskId: z.string().uuid(),
    linkedAt: z.string().datetime(),
    linkedByUserId: z.string().min(1),
  })
  .strict();

/** Passed to Tasks unchanged; Tasks validates and owns the new task. */
export const CreateMilestoneTaskSchema = CreateEmployeeTaskSchema;
export const LinkMilestoneTaskSchema = z.object({ taskId: z.string().uuid() }).strict();

/** A linked task as Tasks returns it to this reader now. */
export const InitiativeTaskSchema = EmployeeTaskSchema.pick({
  id: true,
  title: true,
  status: true,
  dueAt: true,
  ownerName: true,
  ownerArchived: true,
})
  .extend({
    milestoneId: z.string().uuid(),
    /** Decided by Tasks: open, and due before today in the workspace timezone. */
    overdue: z.boolean(),
  })
  .strict();
const taskCount = z.number().int().nonnegative();
/** Counts of the tasks this reader may see. Overdue tasks are also counted as open. */
export const TaskCountsSchema = z
  .object({ open: taskCount, completed: taskCount, overdue: taskCount })
  .strict();
export const InitiativeTasksSchema = z
  .object({
    /** `false` when the reader cannot use Tasks or the app is disabled. */
    available: z.boolean(),
    /** Workspace timezone in which Tasks shows due dates. */
    timezone: z.string().min(1),
    items: z.array(InitiativeTaskSchema),
    /** One entry per milestone, in milestone order. */
    progress: z.array(TaskCountsSchema.extend({ milestoneId: z.string().uuid() }).strict()),
    /** Linked tasks the reader may not see, per milestone. They are in no other count. */
    hidden: z.array(
      z.object({ milestoneId: z.string().uuid(), count: z.number().int().positive() }).strict()
    ),
    access: z.object({ canCreate: z.boolean(), canLink: z.boolean() }).strict(),
  })
  .strict();

/** Id of the `milestone` task source. Both parts are needed to link back to the milestone. */
export const milestoneTaskSourceId = (initiativeId: string, milestoneId: string) =>
  `${initiativeId}_${milestoneId}`;
export function parseMilestoneTaskSourceId(id: string) {
  const [initiativeId, milestoneId, ...rest] = id.split("_");
  const uuid = z.string().uuid();
  return rest.length === 0 &&
    uuid.safeParse(initiativeId).success &&
    uuid.safeParse(milestoneId).success
    ? { initiativeId, milestoneId }
    : null;
}

export type Milestone = z.infer<typeof MilestoneSchema>;
export type MilestoneTaskLink = z.infer<typeof MilestoneTaskLinkSchema>;
export type CreateMilestoneTask = z.infer<typeof CreateMilestoneTaskSchema>;
export type TaskCounts = z.infer<typeof TaskCountsSchema>;
export type InitiativeTask = z.infer<typeof InitiativeTaskSchema>;
export type InitiativeTasks = z.infer<typeof InitiativeTasksSchema>;
