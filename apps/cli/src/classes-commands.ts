import {
  parseRouteCommand,
  readRoute as get,
  routeHelp,
  runRouteCommand,
  writeRoute as send,
  type CrmApi,
  type CrmOptions,
  type CrmRoute,
  type ParsedCrmCommand,
  type RouteGroup,
} from "./crm-commands";

/**
 * The API takes the retry key from the X-Idempotency-Key header on these writes. It stores the
 * result only after the write has finished, so the CLI sends each of them once and leaves a
 * repeat to the user.
 */
const deduplicated: Partial<CrmRoute> = { idempotency: "header", manualRetry: true };
const remove: Partial<CrmRoute> = { body: undefined, confirm: true };
/** Students are customer records with the student role, which the API fixes on these routes. */
const student: Partial<CrmRoute> = { base: "customers" };

/**
 * Teaching routes a signed-in tutor can use. Billing settings, billing runs, month locks,
 * enrolment billing plans, invoice generation and applications stay in the web app.
 */
export const classesRoutes: Record<string, Record<string, CrmRoute>> = {
  programs: {
    list: get("programs", "List programs (--query levelTag=B1)", true),
    get: get("programs/:programId", "Show a program with its session and milestone templates"),
    create: send(
      "POST",
      "programs",
      "Create a program, optionally with sessionTemplates and milestoneTemplates",
      deduplicated
    ),
    update: send("PATCH", "programs/:programId", "Update a program"),
    "set-session-templates": send(
      "PUT",
      "programs/:programId/session-templates",
      "Replace the program's session templates (items)"
    ),
    "set-milestone-templates": send(
      "PUT",
      "programs/:programId/milestone-templates",
      "Replace the program's milestone templates (items)"
    ),
    delete: send("DELETE", "programs/:programId", "Delete a program", remove),
    "create-group": send(
      "POST",
      "programs/:programId/create-cohort",
      "Create a class group from a program and its templates",
      deduplicated
    ),
  },
  groups: {
    list: get("class-groups", "List class groups", true),
    get: get("class-groups/:groupId", "Show a class group"),
    create: send("POST", "class-groups", "Create a class group", deduplicated),
    update: send("PATCH", "class-groups/:groupId", "Update a class group"),
    "set-lifecycle": send(
      "POST",
      "class-groups/:groupId/lifecycle",
      "Move a class group to another lifecycle stage (lifecycle)"
    ),
    team: get("class-groups/:groupId/team", "List the instructors of a class group"),
    "set-team": send(
      "PUT",
      "class-groups/:groupId/team",
      "Replace the instructors of a class group (members)"
    ),
    outcomes: get("class-groups/:groupId/outcomes-summary", "Show milestone completion totals"),
    "generate-sessions": send(
      "POST",
      "class-groups/:groupId/sessions/generate",
      "Create sessions from the class group's schedule",
      { body: "optional" }
    ),
  },
  sessions: {
    list: get("sessions", "List sessions (--query classGroupId=... --query dateFrom=...)", true),
    get: get("sessions/:sessionId", "Show a session"),
    create: send("POST", "sessions", "Create a session", deduplicated),
    "create-recurring": send(
      "POST",
      "sessions/recurring",
      "Create a series of sessions",
      deduplicated
    ),
    update: send(
      "PATCH",
      "sessions/:sessionId",
      "Update a session, such as topic, notes or status"
    ),
  },
  students: {
    list: get(
      "students",
      "List students (--query q=... --query includeArchived=true)",
      true,
      student
    ),
    get: get("students/:studentId", "Show a student", undefined, student),
    create: send("POST", "students", "Add a student (displayName, and email or phone if known)", {
      ...deduplicated,
      ...student,
    }),
    update: send("PATCH", "students/:studentId", "Update a student's details", student),
  },
  enrollments: {
    list: get("enrollments", "List enrolments (--query classGroupId=...)", true),
    create: send(
      "POST",
      "enrollments",
      "Enrol a student (classGroupId, studentClientId, payerClientId)",
      deduplicated
    ),
    update: send("PATCH", "enrollments/:enrollmentId", "Update an enrolment"),
  },
  attendance: {
    get: get("sessions/:sessionId/attendance", "Show the attendance of a session"),
    set: send(
      "PUT",
      "sessions/:sessionId/attendance",
      "Record attendance for a session (items)",
      deduplicated
    ),
  },
  milestones: {
    list: get("class-groups/:groupId/milestones", "List the milestones of a class group"),
    create: send(
      "POST",
      "class-groups/:groupId/milestones",
      "Add a milestone to a class group",
      deduplicated
    ),
    update: send("PATCH", "milestones/:milestoneId", "Update a milestone"),
    delete: send("DELETE", "milestones/:milestoneId", "Delete a milestone", remove),
    "set-completion": send(
      "PUT",
      "milestones/:milestoneId/completions/:enrollmentId",
      "Record a student's result for a milestone (status, score, feedback)"
    ),
  },
  resources: {
    list: get("class-groups/:groupId/resources", "List the resources of a class group"),
    create: send(
      "POST",
      "class-groups/:groupId/resources",
      "Add a link, document or recording to a class group",
      deduplicated
    ),
    update: send("PATCH", "resources/:resourceId", "Update a resource"),
    delete: send("DELETE", "resources/:resourceId", "Delete a resource", remove),
    reorder: send(
      "PUT",
      "class-groups/:groupId/resources/reorder",
      "Set the order of a class group's resources (orderedIds)"
    ),
  },
};

const classesGroup: RouteGroup = { name: "classes", label: "Classes", routes: classesRoutes };

export const classesHelp = `Classes (each command requires --workspace <id-or-slug> and supports --json)
  corely classes <resource> <action> [<id>...] [--data <json | @file | ->] [--query key=value]
    [--idempotency-key <key>] [--yes]
  Run corely classes --help to list every resource and action.
  Billing and invoices stay in the web app.`;

export function classesCommandList() {
  return routeHelp(classesGroup);
}

export function parseClassesCommand(positionals: string[], options: CrmOptions) {
  return parseRouteCommand(classesGroup, positionals, options);
}

export function runClassesCommand(
  command: ParsedCrmCommand,
  options: CrmOptions,
  workspaceId: string,
  api: CrmApi
) {
  return runRouteCommand(classesGroup, command, options, workspaceId, api);
}
