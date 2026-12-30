import { useId, useState } from "react";
import { SupportEmailCcSchema, SUPPORT_EMAIL_MAX_CC } from "@corely/contracts";
import { Button, Input, Label } from "@corely/ui";

type Props = {
  label: string;
  help: string;
  addLabel: string;
  removeLabel: string;
  clearLabel: string;
  invalidLabel: string;
  value: string[];
  onChange: (addresses: string[]) => void;
  onPendingChange: (pending: boolean) => void;
  disabled?: boolean;
};

export function SupportEmailCcField({
  label,
  help,
  addLabel,
  removeLabel,
  clearLabel,
  invalidLabel,
  value,
  onChange,
  onPendingChange,
  disabled,
}: Props) {
  const field = useId();
  const [entry, setEntry] = useState("");
  const [invalid, setInvalid] = useState(false);
  const add = () => {
    const components = entry.split(",").map((address) => address.trim());
    const parsed = SupportEmailCcSchema.safeParse([...value, ...components]);
    if (!parsed.success) {
      setInvalid(true);
      return;
    }
    onChange(parsed.data);
    setEntry("");
    onPendingChange(false);
    setInvalid(false);
  };
  return (
    <div className="grid min-w-0 gap-2">
      <Label htmlFor={field}>{label}</Label>
      <p className="text-sm text-muted-foreground" id={field + "-help"}>
        {help}
      </p>
      {value.length > 0 && (
        <ul className="grid gap-1">
          {value.map((address) => (
            <li
              className="flex flex-wrap items-center justify-between gap-2 rounded border p-2"
              key={address}
            >
              <span className="min-w-0 break-all text-sm">{address}</span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={disabled}
                aria-label={removeLabel + " " + address}
                onClick={() => onChange(value.filter((current) => current !== address))}
              >
                {removeLabel}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <Input
          id={field}
          type="text"
          inputMode="email"
          autoComplete="off"
          className="min-w-40 flex-1"
          aria-describedby={field + "-help"}
          aria-invalid={invalid}
          maxLength={SUPPORT_EMAIL_MAX_CC * 255}
          disabled={disabled}
          value={entry}
          onChange={(event) => {
            setEntry(event.target.value);
            onPendingChange(Boolean(event.target.value.trim()));
            setInvalid(false);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && entry.trim()) {
              event.preventDefault();
              add();
            }
          }}
        />
        <Button type="button" variant="outline" disabled={disabled || !entry.trim()} onClick={add}>
          {addLabel}
        </Button>
        {(value.length > 0 || entry.trim()) && (
          <Button
            type="button"
            variant="ghost"
            disabled={disabled}
            onClick={() => {
              onChange([]);
              setEntry("");
              onPendingChange(false);
              setInvalid(false);
            }}
          >
            {clearLabel}
          </Button>
        )}
      </div>
      {invalid && (
        <p role="alert" className="text-sm text-destructive">
          {invalidLabel}
        </p>
      )}
    </div>
  );
}
