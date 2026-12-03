import { CrmSelect, CrmSelectItem } from "../components/crm-select";
import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";
import React, { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Pencil, Plus, Save, Sparkles, Trash2, X } from "lucide-react";
import {
  LoadingSkeleton,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Label,
  Textarea,
} from "@corely/ui";
import type { SequenceStepType, UpdateSequenceInput } from "@corely/contracts";
import { crmApi } from "@corely/web-shared/lib/crm-api";
import { toast } from "sonner";

type EditableStep = {
  id: string;
  type: SequenceStepType;
  dayDelay: string;
  templateSubject: string;
  templateBody: string;
};

const createStep = (overrides?: Partial<EditableStep>): EditableStep => ({
  id: crypto.randomUUID(),
  type: "TASK",
  dayDelay: "0",
  templateSubject: "",
  templateBody: "",
  ...overrides,
});

const NAILS_PRESET_STEPS: EditableStep[] = [
  createStep({
    type: "EMAIL_AUTO",
    dayDelay: "0",
    templateSubject: "Welcome to Corely Nails",
    templateBody:
      "Hi there,\n\nThanks for your interest. You can preview our demo website here: https://nails.corely.one/\n\nReply to this email if you want us to walk you through it live.",
  }),
  createStep({
    type: "EMAIL_AUTO",
    dayDelay: "3",
    templateSubject: "Quick follow-up on your nails demo",
    templateBody:
      "Hi again,\n\nJust following up to see if you had time to check the demo: https://nails.corely.one/\n\nHappy to answer any questions.",
  }),
  createStep({
    type: "EMAIL_AUTO",
    dayDelay: "7",
    templateSubject: "Final follow-up this week",
    templateBody:
      "Hi,\n\nFinal follow-up from our side this week. If it helps, we can tailor the setup for your business.\n\nDemo link: https://nails.corely.one/",
  }),
];

export default function SequenceDetailPage() {
  const uiCopy = useUiCopy("ui.crm-sequencedetailpage");
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [isEditing, setIsEditing] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [steps, setSteps] = useState<EditableStep[]>([]);

  const {
    data: sequence,
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: ["sequence", id],
    queryFn: () => crmApi.getSequence(id ?? ""),
    enabled: Boolean(id),
  });

  useEffect(() => {
    if (!sequence) {
      return;
    }
    setName(sequence.name);
    setDescription(sequence.description ?? "");
    setSteps(
      (sequence.steps ?? [])
        .slice()
        .sort((a, b) => a.stepOrder - b.stepOrder)
        .map((step) =>
          createStep({
            id: step.id,
            type: step.type,
            dayDelay: String(step.dayDelay),
            templateSubject: step.templateSubject ?? "",
            templateBody: step.templateBody ?? "",
          })
        )
    );
    setIsEditing(false);
  }, [sequence]);

  const updateMutation = useMutation({
    mutationFn: (input: UpdateSequenceInput) => crmApi.updateSequence(id ?? "", input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["sequences"] });
      void queryClient.invalidateQueries({ queryKey: ["sequence", id] });
      toast.success(uiCopy("sequence-updated"));
      setIsEditing(false);
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : "Failed to update sequence");
    },
  });

  const isPresetDisabled = useMemo(
    () =>
      steps.length === NAILS_PRESET_STEPS.length &&
      steps.every((step) => step.type === "EMAIL_AUTO"),
    [steps]
  );

  if (!id) {
    return (
      <div className="p-6 lg:p-8">
        <Card>
          <CardContent className="py-6 text-sm text-muted-foreground">
            {uiCopy("invalid-sequence-id")}
          </CardContent>
        </Card>
      </div>
    );
  }

  const setReadonly = !isEditing || updateMutation.isPending;

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    if (!name.trim()) {
      toast.error(uiCopy("sequence-name-is-required"));
      return;
    }
    if (steps.length === 0) {
      toast.error(uiCopy("add-at-least-one"));
      return;
    }

    const normalizedSteps = steps.map((step, index) => ({
      stepOrder: index + 1,
      type: step.type,
      dayDelay: Number(step.dayDelay || "0"),
      templateSubject: step.templateSubject.trim() || undefined,
      templateBody: step.templateBody.trim() || undefined,
    }));

    updateMutation.mutate({
      name: name.trim(),
      description: description.trim() || undefined,
      steps: normalizedSteps,
    });
  };

  const addStep = () => {
    if (setReadonly) {
      return;
    }
    setSteps((prev) => [...prev, createStep()]);
  };

  const removeStep = (stepId: string) => {
    if (setReadonly) {
      return;
    }
    setSteps((prev) => (prev.length === 1 ? prev : prev.filter((step) => step.id !== stepId)));
  };

  const updateStep = (stepId: string, patch: Partial<EditableStep>) => {
    if (setReadonly) {
      return;
    }
    setSteps((prev) => prev.map((step) => (step.id === stepId ? { ...step, ...patch } : step)));
  };

  const applyNailsPreset = () => {
    if (setReadonly) {
      return;
    }
    setName((prev) => prev || "Lead to Won - Nails");
    setDescription(
      (prev) => prev || "Automated day 1/day 3/day 7 email follow-up for nails leads."
    );
    setSteps(NAILS_PRESET_STEPS.map((step) => ({ ...step, id: crypto.randomUUID() })));
  };

  const onCancelEdit = () => {
    if (!sequence) {
      setIsEditing(false);
      return;
    }
    setName(sequence.name);
    setDescription(sequence.description ?? "");
    setSteps(
      (sequence.steps ?? [])
        .slice()
        .sort((a, b) => a.stepOrder - b.stepOrder)
        .map((step) =>
          createStep({
            id: step.id,
            type: step.type,
            dayDelay: String(step.dayDelay),
            templateSubject: step.templateSubject ?? "",
            templateBody: step.templateBody ?? "",
          })
        )
    );
    setIsEditing(false);
  };

  return (
    <div
      className="p-4 sm:p-6 lg:p-8 space-y-6 animate-fade-in"
      data-testid="crm-sequence-detail-page"
    >
      <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          <Button
            variant="ghost"
            size="icon"
            className="shrink-0"
            onClick={() => navigate("/crm/sequences")}
          >
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <h1 className="min-w-0 break-words text-h1 text-foreground">
            {isLoading ? uiCopy("sequence") : (sequence?.name ?? "Sequence")}
          </h1>
        </div>
        {!isLoading && !isError && (
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            {isEditing ? (
              <>
                <Button type="button" variant="outline" onClick={onCancelEdit}>
                  <X className="h-4 w-4" />
                  {uiCopy("cancel")}
                </Button>
                <Button type="submit" form="sequence-detail-form" variant="accent">
                  <Save className="h-4 w-4" />
                  {updateMutation.isPending ? uiCopy("saving") : uiCopy("save")}
                </Button>
              </>
            ) : (
              <Button type="button" variant="accent" onClick={() => setIsEditing(true)}>
                <Pencil className="h-4 w-4" />
                {uiCopy("edit")}
              </Button>
            )}
          </div>
        )}
      </div>

      {isLoading ? (
        <LoadingSkeleton variant="detail" label={uiCopy("loading-sequence")} />
      ) : isError || !sequence ? (
        <Card>
          <CardContent className="py-6 space-y-3">
            <p className="text-sm text-muted-foreground">{uiCopy("could-not-load-this")}</p>
            <Button variant="outline" onClick={() => void refetch()}>
              {uiCopy("retry")}
            </Button>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle>
                {isEditing ? uiCopy("edit-sequence") : uiCopy("sequence-details")}
              </CardTitle>
              <Button
                type="button"
                variant="outline"
                onClick={applyNailsPreset}
                disabled={setReadonly || isPresetDisabled}
              >
                <Sparkles className="h-4 w-4" />
                {uiCopy("apply-nails-3-step")}
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            <form
              id="sequence-detail-form"
              className="space-y-4"
              onSubmit={onSubmit}
              data-testid="crm-sequence-detail-form"
            >
              <div>
                <Label htmlFor="sequence-name">{uiCopy("name")}</Label>
                <Input
                  id="sequence-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  disabled={setReadonly}
                  required
                />
              </div>
              <div>
                <Label htmlFor="sequence-description">{uiCopy("description")}</Label>
                <Input
                  id="sequence-description"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  disabled={setReadonly}
                />
              </div>

              <div className="space-y-4">
                {steps.map((step, index) => (
                  <Card key={step.id} className="border-dashed">
                    <CardHeader className="pb-2">
                      <div className="flex items-center justify-between gap-2">
                        <CardTitle className="text-base">
                          {uiCopy("step") + " "}
                          {index + 1}
                        </CardTitle>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          onClick={() => removeStep(step.id)}
                          disabled={setReadonly || steps.length === 1}
                          aria-label={`Remove step ${index + 1}`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div>
                          <Label htmlFor={`sequence-step-type-${step.id}`}>
                            {uiCopy("step-type")}
                          </Label>
                          <CrmSelect
                            id={`sequence-step-type-${step.id}`}
                            value={step.type}
                            disabled={setReadonly}
                            onValueChange={(selectedValue) =>
                              updateStep(step.id, {
                                type: selectedValue as SequenceStepType,
                              })
                            }
                            className="w-full"
                          >
                            <CrmSelectItem value="TASK">{uiCopy("task")}</CrmSelectItem>
                            <CrmSelectItem value="CALL">{uiCopy("call")}</CrmSelectItem>
                            <CrmSelectItem value="EMAIL_MANUAL">
                              {uiCopy("email-manual")}
                            </CrmSelectItem>
                            <CrmSelectItem value="EMAIL_AUTO">{uiCopy("email-auto")}</CrmSelectItem>
                          </CrmSelect>
                        </div>
                        <div>
                          <Label htmlFor={`sequence-day-delay-${step.id}`}>
                            {uiCopy("day-delay")}
                          </Label>
                          <Input
                            id={`sequence-day-delay-${step.id}`}
                            type="number"
                            min={0}
                            value={step.dayDelay}
                            disabled={setReadonly}
                            onChange={(event) =>
                              updateStep(step.id, { dayDelay: event.target.value })
                            }
                          />
                        </div>
                      </div>
                      <div>
                        <Label htmlFor={`sequence-step-subject-${step.id}`}>
                          {uiCopy("step-subject")}
                        </Label>
                        <Input
                          id={`sequence-step-subject-${step.id}`}
                          value={step.templateSubject}
                          disabled={setReadonly}
                          onChange={(event) =>
                            updateStep(step.id, { templateSubject: event.target.value })
                          }
                        />
                      </div>
                      <div>
                        <Label htmlFor={`sequence-step-body-${step.id}`}>
                          {uiCopy("step-body")}
                        </Label>
                        <Textarea
                          id={`sequence-step-body-${step.id}`}
                          rows={4}
                          value={step.templateBody}
                          disabled={setReadonly}
                          onChange={(event) =>
                            updateStep(step.id, { templateBody: event.target.value })
                          }
                        />
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>

              <Button type="button" variant="outline" onClick={addStep} disabled={setReadonly}>
                <Plus className="h-4 w-4" />
                {uiCopy("add-step")}
              </Button>
            </form>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
