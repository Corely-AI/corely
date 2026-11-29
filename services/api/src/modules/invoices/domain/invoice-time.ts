import { createHash } from "node:crypto";
import {
  invoiceLineNetCents,
  type InvoiceTimeEntry,
  type InvoiceTimePreview,
  type InvoiceTimeProject,
} from "@corely/contracts";

export const quantityFromSeconds = (seconds: number) => seconds / 3600;

type ProjectDuration = { project: InvoiceTimeProject; durationSeconds: number };

export function previewInvoiceTime(
  projects: readonly InvoiceTimeProject[],
  entries: readonly InvoiceTimeEntry[]
): InvoiceTimePreview[] {
  const byProject = new Map(projects.map((project) => [project.id, project]));
  const groups = new Map<
    string,
    {
      project: InvoiceTimeProject;
      entries: InvoiceTimeEntry[];
      durations: Map<string, ProjectDuration>;
    }
  >();
  for (const entry of entries) {
    const project = byProject.get(entry.projectId);
    if (entry.invoiceId || !project) {
      continue;
    }
    const key = JSON.stringify([project.customerPartyId, project.currency]);
    const group = groups.get(key) ?? {
      project,
      entries: [],
      durations: new Map<string, ProjectDuration>(),
    };
    group.entries.push(entry);
    group.durations.set(project.id, {
      project,
      durationSeconds:
        (group.durations.get(project.id)?.durationSeconds ?? 0) + entry.durationSeconds,
    });
    groups.set(key, group);
  }
  return Array.from(groups.values(), ({ project, entries: groupEntries, durations }) => {
    const lines = Array.from(durations.values(), ({ project, durationSeconds }) => {
      const { id: projectId, name, hourlyRateCents } = project;
      return {
        projectId,
        name,
        durationSeconds,
        hourlyRateCents,
        subtotalCents: invoiceLineNetCents(quantityFromSeconds(durationSeconds), hourlyRateCents),
      };
    }).sort(
      (left, right) =>
        left.name.localeCompare(right.name) || left.projectId.localeCompare(right.projectId)
    );
    const entryVersions = groupEntries.map(({ id, revision }) => [id, revision]).sort();
    return {
      customerPartyId: project.customerPartyId,
      customerName: project.customerName,
      currency: project.currency,
      version: createHash("sha256").update(JSON.stringify(entryVersions)).digest("hex"),
      entryIds: groupEntries.map(({ id }) => id),
      lines,
      subtotalCents: lines.reduce((subtotal, line) => subtotal + line.subtotalCents, 0),
    };
  }).sort(
    (left, right) =>
      left.customerName.localeCompare(right.customerName) ||
      left.currency.localeCompare(right.currency)
  );
}
