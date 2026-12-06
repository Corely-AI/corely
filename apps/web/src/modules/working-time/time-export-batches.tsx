import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Download } from "lucide-react";
import type { TimeExportBatch } from "@corely/contracts";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  CardContent,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@corely/ui";
import { formatDateTime, formatMonth, formatWorkDate } from "./working-time-format";

/** Signed duration for export lines, e.g. "+0:30 h" or "−4:15 h". */
export function formatDelta(seconds: number, signed: boolean) {
  const minutes = Math.round(Math.abs(seconds) / 60);
  const value = `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")} h`;
  if (!signed) {
    return seconds < 0 ? `−${value}` : value;
  }
  return seconds < 0 ? `−${value}` : `+${value}`;
}

function BatchLines({
  batch,
  sequences,
  lineNumbers,
}: {
  batch: TimeExportBatch;
  sequences: Map<string, number>;
  lineNumbers: Map<string, number>;
}) {
  const { t, i18n } = useTranslation();
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("workingTime.exports.line")}</TableHead>
            <TableHead>{t("workingTime.staff")}</TableHead>
            <TableHead>{t("workingTime.exports.workDate")}</TableHead>
            <TableHead className="text-right">{t("workingTime.worked")}</TableHead>
            <TableHead className="text-right">{t("workingTime.breaks")}</TableHead>
            <TableHead>{t("workingTime.exports.adjusts")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {batch.lines.map((line) => {
            const adjustment = line.lineType === "adjustment";
            return (
              <TableRow key={line.lineId}>
                <TableCell className="whitespace-nowrap">
                  {line.lineNo}{" "}
                  {adjustment && (
                    <Badge variant="warning">{t("workingTime.exports.adjustment")}</Badge>
                  )}
                </TableCell>
                <TableCell>{line.staffName}</TableCell>
                <TableCell className="whitespace-nowrap">
                  {formatWorkDate(line.workDate, i18n.language)}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatDelta(line.workedSeconds, adjustment)}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatDelta(line.breakSeconds, adjustment)}
                </TableCell>
                <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
                  {line.adjustsBatchId
                    ? t(
                        line.adjustsLineId
                          ? "workingTime.exports.adjustsLine"
                          : "workingTime.exports.adjustsBatch",
                        {
                          batch: sequences.get(line.adjustsBatchId) ?? "?",
                          line: line.adjustsLineId
                            ? (lineNumbers.get(line.adjustsLineId) ?? "?")
                            : null,
                        }
                      )
                    : "—"}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

/** Immutable batch history with totals, adjustment lines and CSV download. */
export function ExportBatches({
  batches,
  downloading,
  downloadFailed,
  onDownload,
}: {
  batches: TimeExportBatch[];
  downloading: string | null;
  downloadFailed: boolean;
  onDownload: (batch: Pick<TimeExportBatch, "id" | "month">) => void;
}) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState<string | null>(batches[0]?.id ?? null);
  const sequences = new Map(batches.map((batch) => [batch.id, batch.sequence]));
  const lineNumbers = new Map(
    batches.flatMap((batch) => batch.lines.map((line) => [line.lineId, line.lineNo] as const))
  );
  return (
    <div className="space-y-3">
      {downloadFailed && (
        <Alert variant="destructive">
          <AlertDescription>{t("workingTime.exports.downloadFailed")}</AlertDescription>
        </Alert>
      )}
      {batches.map((batch) => (
        <Card key={batch.id}>
          <CardContent className="space-y-3 p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0 space-y-1">
                <p className="font-medium">
                  {t("workingTime.exports.batchTitle", { sequence: batch.sequence })}{" "}
                  {batch.offset && (
                    <Badge variant="warning">{t("workingTime.exports.offset")}</Badge>
                  )}
                </p>
                <p className="text-sm text-muted-foreground">
                  {t("workingTime.exports.batchMeta", {
                    when: formatDateTime(batch.createdAt, i18n.language),
                    staff: batch.totals.staffCount,
                    lines: batch.totals.lineCount,
                  })}
                </p>
                <p className="text-sm tabular-nums">
                  {t("workingTime.exports.batchTotals", {
                    worked: formatDelta(batch.totals.workedSeconds, false),
                    breaks: formatDelta(batch.totals.breakSeconds, false),
                  })}
                </p>
                {batch.totals.adjustmentLines > 0 && (
                  <Badge variant="warning">
                    {t("workingTime.exports.adjustmentCount", {
                      total: batch.totals.adjustmentLines,
                    })}
                  </Badge>
                )}
              </div>
              <div className="flex shrink-0 flex-wrap gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  aria-expanded={open === batch.id}
                  onClick={() => setOpen(open === batch.id ? null : batch.id)}
                >
                  {t(
                    open === batch.id
                      ? "workingTime.exports.hideLines"
                      : "workingTime.exports.showLines"
                  )}
                </Button>
                <Button
                  size="sm"
                  disabled={downloading === batch.id}
                  onClick={() => onDownload(batch)}
                >
                  <Download className="mr-1 h-4 w-4" />
                  {t("workingTime.exports.download")}
                </Button>
                {batch.relatedBatches?.map((related) => (
                  <Button
                    key={related.id}
                    variant="outline"
                    size="sm"
                    disabled={downloading === related.id}
                    onClick={() => onDownload(related)}
                  >
                    {t("workingTime.exports.downloadRelated", {
                      month: formatMonth(related.month, i18n.language),
                    })}
                  </Button>
                ))}
              </div>
            </div>
            {open === batch.id &&
              (batch.lines.length > 0 ? (
                <BatchLines batch={batch} sequences={sequences} lineNumbers={lineNumbers} />
              ) : (
                <p className="text-sm text-muted-foreground">{t("workingTime.exports.noLines")}</p>
              ))}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
