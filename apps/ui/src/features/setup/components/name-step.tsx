import { Input } from "@/components/ui/input";
import { FieldError } from "./field-error";

export function NameStep({
  name,
  id,
  error,
  onName,
}: {
  name: string;
  id: string;
  error: string;
  onName: (value: string) => void;
}) {
  return (
    <div className="grid gap-2">
      <label htmlFor="product-name" className="text-sm font-medium">
        Product name
      </label>
      <Input
        id="product-name"
        maxLength={80}
        autoComplete="off"
        value={name}
        aria-invalid={!!error}
        aria-describedby={error ? "product-name-error product-name-help" : "product-name-help"}
        onChange={(event) => onName(event.target.value)}
      />
      <FieldError id="product-name-error" message={error} />
      <p id="product-name-help" className="text-[0.8125rem] leading-5 text-muted-foreground">
        For example “Payments Platform” or “Checkout”.
        {id && (
          <>
            {" "}
            Addresses and coding agents will call it <code className="text-foreground [overflow-wrap:anywhere]">{id}</code>, and that cannot be changed later.
          </>
        )}
      </p>
    </div>
  );
}
