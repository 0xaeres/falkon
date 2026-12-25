/** Beside the field it belongs to, and read out when it appears. */
export function FieldError({ id, message }: { id: string; message?: string }) {
  return message ? (
    <p id={id} role="alert" tabIndex={-1} className="text-[0.8125rem] leading-5 text-destructive outline-none [overflow-wrap:anywhere]">
      {message}
    </p>
  ) : null;
}
