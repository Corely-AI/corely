import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { ZodError } from "zod";
import { normalizeError } from "@corely/api-client";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";
import React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Pencil, Archive } from "lucide-react";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
  LoadingSkeleton,
  Checkbox,
  Button,
  Card,
  CardContent,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@corely/ui";
import { CrudListPageLayout, ConfirmDeleteDialog } from "@/shared/crud";
import { customAttributesApi } from "@/lib/custom-attributes-api";

const SUPPORTED_ENTITY_TYPES = ["expense", "party", "crm_lead", "crm_deal"] as const;
type SupportedEntityType = (typeof SUPPORTED_ENTITY_TYPES)[number];

const SUPPORTED_FIELD_TYPES = [
  "TEXT",
  "NUMBER",
  "DATE",
  "BOOLEAN",
  "SELECT",
  "MULTI_SELECT",
  "MONEY",
] as const;
type SupportedFieldType = (typeof SUPPORTED_FIELD_TYPES)[number];

type FormState = {
  id?: string;
  key: string;
  label: string;
  type: SupportedFieldType;
  required: boolean;
  isIndexed: boolean;
  optionsRaw: string;
};

export default function CustomFieldsSettingsPage() {
  const { t } = useTranslation();
  const uiCopy = useUiCopy("ui.settings-customfieldssettingspage");
  const queryClient = useQueryClient();
  const { data: access } = useEffectivePermissions();
  const canManage = hasPermission(access?.permissions, "settings.customization.manage");
  const [params] = useSearchParams();
  const [entityType, setEntityType] = React.useState<SupportedEntityType>(() => {
    const value = params.get("entityType");
    return SUPPORTED_ENTITY_TYPES.find((type) => type === value) ?? "expense";
  });
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [formState, setFormState] = React.useState<FormState | null>(null);

  const {
    data: definitions = [],
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: ["custom-fields-settings", entityType],
    queryFn: () => customAttributesApi.listCustomFieldDefinitions(entityType),
  });

  const saveMutation = useMutation({
    mutationFn: async (payload: FormState) => {
      const options = payload.optionsRaw
        ? payload.optionsRaw
            .split(",")
            .map((item) => item.trim())
            .filter(Boolean)
        : undefined;

      if (payload.id) {
        return customAttributesApi.updateCustomFieldDefinition(payload.id, {
          label: payload.label,
          required: payload.required,
          isIndexed: payload.isIndexed,
          ...(options ? { options } : {}),
        });
      }

      return customAttributesApi.createCustomFieldDefinition({
        tenantId: "",
        entityType,
        key: payload.key.trim(),
        label: payload.label.trim(),
        type: payload.type,
        required: payload.required,
        isIndexed: payload.isIndexed,
        ...(options ? { options } : {}),
      });
    },
    onSuccess: async () => {
      setDialogOpen(false);
      setFormState(null);
      await queryClient.invalidateQueries({ queryKey: ["custom-fields-settings", entityType] });
    },
  });

  const archiveMutation = useMutation({
    mutationFn: (id: string) => customAttributesApi.deleteCustomFieldDefinition(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["custom-fields-settings", entityType] });
    },
  });

  const openCreateDialog = () => {
    saveMutation.reset();
    setFormState({
      key: "",
      label: "",
      type: "TEXT",
      required: false,
      isIndexed: false,
      optionsRaw: "",
    });
    setDialogOpen(true);
  };

  const onEntityTypeChange = (value: string) => {
    if (SUPPORTED_ENTITY_TYPES.includes(value as SupportedEntityType)) {
      setEntityType(value as SupportedEntityType);
    }
  };

  const onFieldTypeChange = (value: string) => {
    if (SUPPORTED_FIELD_TYPES.includes(value as SupportedFieldType) && formState) {
      setFormState({ ...formState, type: value as SupportedFieldType });
    }
  };

  return (
    <>
      <CrudListPageLayout
        title={uiCopy("custom-fields")}
        subtitle={t("crm.fields.settingsHelp")}
        primaryAction={
          <Button data-testid="custom-field-new" disabled={!canManage} onClick={openCreateDialog}>
            <Plus className="h-4 w-4 mr-2" />
            {uiCopy("new-field")}
          </Button>
        }
      >
        <Card>
          <CardContent className="p-4 space-y-4">
            <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center">
              <Label htmlFor="custom-definition-entity">{uiCopy("entity-type")}</Label>
              <Select value={entityType} onValueChange={onEntityTypeChange}>
                <SelectTrigger id="custom-definition-entity" className="w-full sm:w-[260px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="expense">{uiCopy("expense")}</SelectItem>
                  <SelectItem value="party">{t("crm.fields.identities")}</SelectItem>
                  <SelectItem value="crm_lead">{t("crm.fields.leads")}</SelectItem>
                  <SelectItem value="crm_deal">{t("crm.fields.deals")}</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {archiveMutation.isError && (
              <p role="alert" className="text-sm text-destructive">
                {normalizeError(archiveMutation.error).detail}
              </p>
            )}
            {isError ? (
              <div role="alert" className="space-y-3">
                <p>{t("common.error")}</p>
                <Button variant="outline" onClick={() => void refetch()}>
                  {t("common.retry")}
                </Button>
              </div>
            ) : isLoading ? (
              <LoadingSkeleton variant="list" label={uiCopy("loading-custom-fields")} />
            ) : (
              <div className="overflow-x-auto">
                <Table className="w-full table-fixed">
                  <TableHeader>
                    <TableRow>
                      <TableHead>{uiCopy("label")}</TableHead>
                      <TableHead className="hidden md:table-cell md:w-36">
                        {uiCopy("key")}
                      </TableHead>
                      <TableHead className="hidden md:table-cell md:w-28">
                        {uiCopy("type")}
                      </TableHead>
                      <TableHead className="hidden md:table-cell md:w-24">
                        {uiCopy("required")}
                      </TableHead>
                      <TableHead className="hidden md:table-cell md:w-24">
                        {uiCopy("indexed")}
                      </TableHead>
                      <TableHead className="hidden md:table-cell md:w-28">
                        {uiCopy("status")}
                      </TableHead>
                      <TableHead className="w-32 md:w-48 text-right">{uiCopy("actions")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {definitions.map((definition) => (
                      <TableRow key={definition.id}>
                        <TableCell className="[overflow-wrap:anywhere]">
                          <p className="font-medium">{definition.label}</p>
                          <p className="text-xs text-muted-foreground md:hidden">
                            {t("crm.fields.types." + definition.type)}
                          </p>
                        </TableCell>
                        <TableCell className="hidden md:table-cell font-mono text-xs break-all">
                          {definition.key}
                        </TableCell>
                        <TableCell className="hidden md:table-cell">
                          {t("crm.fields.types." + definition.type)}
                        </TableCell>
                        <TableCell className="hidden md:table-cell">
                          {definition.required ? uiCopy("yes") : uiCopy("no")}
                        </TableCell>
                        <TableCell className="hidden md:table-cell">
                          {definition.isIndexed ? uiCopy("yes") : uiCopy("no")}
                        </TableCell>
                        <TableCell className="hidden md:table-cell">
                          {definition.isActive ? uiCopy("active") : uiCopy("archived")}
                        </TableCell>
                        <TableCell>
                          <div className="flex justify-end gap-2">
                            <Button
                              size="icon"
                              variant="ghost"
                              disabled={!canManage}
                              aria-label={t("common.edit") + " " + definition.label}
                              onClick={() => {
                                saveMutation.reset();
                                setFormState({
                                  id: definition.id,
                                  key: definition.key,
                                  label: definition.label,
                                  type: definition.type,
                                  required: definition.required,
                                  isIndexed: definition.isIndexed,
                                  optionsRaw: Array.isArray(definition.options)
                                    ? definition.options.join(",")
                                    : "",
                                });
                                setDialogOpen(true);
                              }}
                            >
                              <Pencil className="h-4 w-4" />
                            </Button>
                            <ConfirmDeleteDialog
                              trigger={
                                <Button
                                  size="sm"
                                  className="size-11 md:w-auto"
                                  variant="destructive"
                                  disabled={!canManage}
                                  aria-label={uiCopy("archive") + " " + definition.label}
                                >
                                  <Archive className="size-4 md:hidden" aria-hidden="true" />
                                  <span className="sr-only md:not-sr-only">
                                    {uiCopy("archive")}
                                  </span>
                                </Button>
                              }
                              title={uiCopy("archive-custom-field")}
                              description={uiCopy("this-field-will-be")}
                              onConfirm={() => archiveMutation.mutate(definition.id)}
                              isLoading={archiveMutation.isPending}
                            />
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      </CrudListPageLayout>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-h-[85svh] overflow-y-auto" closeLabel={t("common.close")}>
          <DialogHeader className="pr-10">
            <DialogTitle>
              {formState?.id ? uiCopy("edit-custom-field") : uiCopy("create-custom-field")}
            </DialogTitle>
          </DialogHeader>
          {formState ? (
            <div className="space-y-3">
              <div>
                <Label htmlFor="custom-definition-key">{uiCopy("key")}</Label>
                <Input
                  id="custom-definition-key"
                  maxLength={80}
                  value={formState.key}
                  onChange={(event) => setFormState({ ...formState, key: event.target.value })}
                  disabled={Boolean(formState.id)}
                />
              </div>
              <div>
                <Label htmlFor="custom-definition-label">{uiCopy("label")}</Label>
                <Input
                  id="custom-definition-label"
                  maxLength={120}
                  value={formState.label}
                  onChange={(event) => setFormState({ ...formState, label: event.target.value })}
                />
              </div>
              <div>
                <Label>{uiCopy("type")}</Label>
                <Select
                  value={formState.type}
                  onValueChange={onFieldTypeChange}
                  disabled={Boolean(formState.id)}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="TEXT">{t("crm.fields.types.TEXT")}</SelectItem>
                    <SelectItem value="NUMBER">{uiCopy("number")}</SelectItem>
                    <SelectItem value="DATE">{t("crm.fields.types.DATE")}</SelectItem>
                    <SelectItem value="BOOLEAN">{uiCopy("boolean")}</SelectItem>
                    <SelectItem value="SELECT">{uiCopy("select")}</SelectItem>
                    <SelectItem value="MULTI_SELECT">{uiCopy("multi-select")}</SelectItem>
                    <SelectItem value="MONEY">{t("crm.fields.types.MONEY")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>{uiCopy("options-comma-separated-for")}</Label>
                <Input
                  value={formState.optionsRaw}
                  onChange={(event) =>
                    setFormState({
                      ...formState,
                      optionsRaw: event.target.value,
                    })
                  }
                />
              </div>
              <div className="flex items-center gap-2">
                <Checkbox
                  id="required"
                  checked={formState.required}
                  onCheckedChange={(checked) =>
                    setFormState({
                      ...formState,
                      required: checked === true,
                    })
                  }
                />
                <Label htmlFor="required">{uiCopy("required")}</Label>
              </div>
              <div className="flex items-center gap-2">
                <Checkbox
                  id="indexed"
                  checked={formState.isIndexed}
                  onCheckedChange={(checked) =>
                    setFormState({
                      ...formState,
                      isIndexed: checked === true,
                    })
                  }
                />
                <Label htmlFor="indexed">{uiCopy("indexed-for-filtering")}</Label>
              </div>
              {saveMutation.isError && (
                <p role="alert" className="text-sm text-destructive">
                  {saveMutation.error instanceof ZodError
                    ? t("crm.fields.definitionRequired")
                    : normalizeError(saveMutation.error).detail}
                </p>
              )}
              <Button
                className="w-full"
                onClick={() => saveMutation.mutate(formState)}
                disabled={!canManage || saveMutation.isPending}
              >
                {saveMutation.isPending ? uiCopy("saving") : uiCopy("save")}
              </Button>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
