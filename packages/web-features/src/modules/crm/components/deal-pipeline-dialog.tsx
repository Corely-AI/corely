import { CrmSelect, CrmSelectItem } from "./crm-select";
import { useId, useRef, useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { normalizeError } from "@corely/api-client";
import {
  CRM_PIPELINE_CONFLICT_CODES,
  DEFAULT_DEAL_PIPELINE_ID,
  type DealPipeline,
} from "@corely/contracts";
import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  Input,
  Label,
  Textarea,
  Checkbox,
} from "@corely/ui";
import { crmApi } from "@corely/web-shared/lib/crm-api";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { workspaceQueryKeys } from "@corely/web-shared/shared/workspaces/workspace-query-keys";
import { dealPipelineQueryKey, dealPipelinesQueryKey } from "../hooks/use-deal-pipeline";

type StageFields = { id: string; name: string; color: string; probability: string };

type DealPipelineDialogProps = {
  pipeline?: DealPipeline;
  trigger: HTMLButtonElement;
  onClose: () => void;
  onSaved: (pipeline: DealPipeline) => void;
};

const emptyStage = (): StageFields => ({
  id: crypto.randomUUID(),
  name: "",
  color: "",
  probability: "",
});

export function DealPipelineDialog({
  pipeline,
  trigger,
  onClose,
  onSaved,
}: DealPipelineDialogProps) {
  const { t } = useTranslation();
  const id = useId();
  const key = useRef<{ payload: string; id: string } | null>(null);
  const { activeWorkspaceId } = useWorkspace();
  const client = useQueryClient();
  const original = pipeline?.stages.filter((stage) => !stage.isClosedStage && !stage.isRetired);
  const [name, setName] = useState(pipeline?.name ?? "");
  const [description, setDescription] = useState(pipeline?.description ?? "");
  const [archived, setArchived] = useState(pipeline?.isArchived ?? false);
  const [destinationStageId, setDestinationStageId] = useState("");
  const [stages, setStages] = useState<StageFields[]>(
    () =>
      original?.map((stage) => ({
        id: stage.id,
        name: stage.name,
        color: stage.color ?? "",
        probability: stage.probability?.toString() ?? "",
      })) ?? [emptyStage()]
  );
  const removed = original?.some(
    (stage) => !stages.some(({ id: currentId }) => currentId === stage.id)
  );

  const save = useMutation({
    mutationFn: () => {
      const fields = {
        name: name.trim(),
        description: description.trim() || null,
        stages: stages.map((stage) => ({
          id: stage.id,
          name: stage.name.trim(),
          color: stage.color || undefined,
          probability: stage.probability === "" ? undefined : Number(stage.probability),
        })),
      };
      if (pipeline) {
        return crmApi.updateDealPipeline(pipeline.id, {
          ...fields,
          expectedVersion: pipeline.version,
          isArchived: archived,
          destinationStageId: destinationStageId || undefined,
        });
      }
      const payload = JSON.stringify(fields);
      if (key.current?.payload !== payload) {
        key.current = { payload, id: crypto.randomUUID() };
      }
      return crmApi.createDealPipeline({ ...fields, idempotencyKey: key.current.id });
    },
    onError: (error) => {
      if (normalizeError(error).code === CRM_PIPELINE_CONFLICT_CODES.version) {
        void client.invalidateQueries({ queryKey: dealPipelinesQueryKey(activeWorkspaceId) });
      }
    },
    onSuccess: (saved) => {
      client.setQueryData<DealPipeline[]>(dealPipelinesQueryKey(activeWorkspaceId), (previous) =>
        previous
          ? previous.some((item) => item.id === saved.id)
            ? previous.map((item) => (item.id === saved.id ? saved : item))
            : [...previous, saved]
          : previous
      );
      void client.invalidateQueries({ queryKey: dealPipelinesQueryKey(activeWorkspaceId) });
      void client.invalidateQueries({ queryKey: dealPipelineQueryKey(activeWorkspaceId) });
      void client.invalidateQueries({ queryKey: workspaceQueryKeys.deals.all(activeWorkspaceId) });
      void client.invalidateQueries({ queryKey: ["deal"] });
      onSaved(saved);
    },
  });

  const error = save.isError ? normalizeError(save.error) : null;
  const conflictMessage = Object.entries(CRM_PIPELINE_CONFLICT_CODES).find(
    ([, code]) => code === error?.code
  )?.[0];

  function changeStage(stageId: string, patch: Partial<StageFields>) {
    setStages((items) =>
      items.map((stage) => (stage.id === stageId ? { ...stage, ...patch } : stage))
    );
  }

  function moveStage(index: number, offset: number) {
    setStages((items) => {
      const next = [...items];
      [next[index], next[index + offset]] = [next[index + offset], next[index]];
      return next;
    });
  }

  function removeStage(stageId: string) {
    setStages((items) => items.filter((stage) => stage.id !== stageId));
    if (destinationStageId === stageId) {
      setDestinationStageId("");
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    save.mutate();
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !save.isPending) {
          onClose();
        }
      }}
    >
      <DialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          trigger.focus();
        }}
        className="max-h-[85dvh] sm:max-w-xl"
      >
        <DialogHeader>
          <DialogTitle>
            {t(pipeline ? "crm.pipelineManagement.manage" : "crm.pipelineManagement.create")}
          </DialogTitle>
          <DialogDescription>{t("crm.pipelineManagement.help")}</DialogDescription>
        </DialogHeader>
        <form className="space-y-5" onSubmit={submit}>
          <div className="space-y-2">
            <Label htmlFor={`${id}-name`}>{t("crm.pipelineManagement.name")}</Label>
            <Input
              id={`${id}-name`}
              required
              maxLength={100}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${id}-description`}>{t("crm.pipelineManagement.description")}</Label>
            <Textarea
              id={`${id}-description`}
              maxLength={500}
              rows={2}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>
          <fieldset className="space-y-3">
            <legend className="text-sm font-medium">{t("crm.pipelineManagement.stages")}</legend>
            {stages.map((stage, index) => {
              const stageName = stage.name || String(index + 1);
              return (
                <div
                  key={stage.id}
                  className="rounded-md border p-3 space-y-3"
                  data-testid="crm-pipeline-stage"
                >
                  <div className="space-y-1">
                    <Label htmlFor={`${id}-${stage.id}`}>
                      {t("crm.pipelineManagement.stageName")}
                    </Label>
                    <Input
                      id={`${id}-${stage.id}`}
                      value={stage.name}
                      required
                      maxLength={80}
                      onChange={(event) => changeStage(stage.id, { name: event.target.value })}
                    />
                  </div>
                  <div className="flex flex-wrap items-end gap-2">
                    <div className="min-w-24 flex-1 space-y-1">
                      <Label htmlFor={`${id}-${stage.id}-color`}>
                        {t("crm.pipelineManagement.color")}
                      </Label>
                      <Input
                        id={`${id}-${stage.id}-color`}
                        placeholder="#2563eb"
                        maxLength={7}
                        pattern="#[0-9a-fA-F]{6}"
                        value={stage.color}
                        onChange={(event) => changeStage(stage.id, { color: event.target.value })}
                      />
                    </div>
                    <div className="min-w-24 flex-1 space-y-1">
                      <Label htmlFor={`${id}-${stage.id}-probability`}>
                        {t("crm.pipelineManagement.probability")}
                      </Label>
                      <Input
                        id={`${id}-${stage.id}-probability`}
                        type="number"
                        min={0}
                        max={100}
                        value={stage.probability}
                        onChange={(event) =>
                          changeStage(stage.id, { probability: event.target.value })
                        }
                      />
                    </div>
                    <div className="flex gap-1">
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        disabled={index === 0}
                        aria-label={t("crm.pipelineManagement.moveUp", { name: stageName })}
                        onClick={() => moveStage(index, -1)}
                      >
                        <ArrowUp className="size-4" />
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        disabled={index === stages.length - 1}
                        aria-label={t("crm.pipelineManagement.moveDown", { name: stageName })}
                        onClick={() => moveStage(index, 1)}
                      >
                        <ArrowDown className="size-4" />
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        disabled={stages.length === 1}
                        aria-label={t("crm.pipelineManagement.retire", { name: stageName })}
                        onClick={() => removeStage(stage.id)}
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </div>
                  </div>
                </div>
              );
            })}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={stages.length >= 30}
              onClick={() => setStages((items) => [...items, emptyStage()])}
            >
              <Plus className="size-4" /> {t("crm.pipelineManagement.addStage")}
            </Button>
          </fieldset>
          {removed && (
            <div className="space-y-2">
              <Label htmlFor={`${id}-destination`}>{t("crm.pipelineManagement.destination")}</Label>
              <CrmSelect
                id={`${id}-destination`}
                value={destinationStageId}
                aria-describedby={`${id}-destination-help`}
                onValueChange={(selectedValue) => {
                  setDestinationStageId(selectedValue);
                  if (conflictMessage === "destinationRequired") {
                    save.reset();
                  }
                }}
                className="w-full"
              >
                <CrmSelectItem value="">
                  {t("crm.pipelineManagement.chooseDestination")}
                </CrmSelectItem>
                {stages
                  .filter((stage) => stage.name.trim())
                  .map((stage) => (
                    <CrmSelectItem key={stage.id} value={stage.id}>
                      {stage.name}
                    </CrmSelectItem>
                  ))}
              </CrmSelect>
              <p id={`${id}-destination-help`} className="text-sm text-muted-foreground">
                {t("crm.pipelineManagement.destinationHelp")}
              </p>
            </div>
          )}
          {pipeline && pipeline.id !== DEFAULT_DEAL_PIPELINE_ID && (
            <label className="flex items-center gap-2 text-sm">
              <Checkbox
                className="size-4"
                checked={archived}
                onCheckedChange={(selectedValue) => setArchived(selectedValue === true)}
              />
              {t("crm.pipelineManagement.archived")}
            </label>
          )}
          {error && (
            <p
              role="alert"
              className="rounded-md border border-destructive/70 bg-destructive/10 px-3 py-2 text-sm text-foreground"
            >
              {conflictMessage
                ? t(`crm.pipelineManagement.conflicts.${conflictMessage}`)
                : error.detail || t("crm.pipelineManagement.saveFailed")}
            </p>
          )}
          <DialogFooter className="gap-2 sm:space-x-0">
            <Button type="button" variant="outline" disabled={save.isPending} onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button
              type="submit"
              disabled={
                save.isPending || !name.trim() || stages.some((stage) => !stage.name.trim())
              }
            >
              {save.isPending ? t("common.saving") : t("common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
