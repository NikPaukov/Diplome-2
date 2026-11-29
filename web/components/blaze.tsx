/**
 * Trail blaze: white–amber–white stripes, as painted on trees along a marked route.
 * The logo mark and the "you are here" marker; always decorative. `className` sets the edge colour.
 */
export function Blaze({
  height = 24,
  className = "border-default-300",
}: {
  height?: number;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={`inline-flex shrink-0 flex-col overflow-hidden rounded-[3px] border ${className}`}
      style={{ width: Math.round(height * 0.75), height }}
    >
      <span className="flex-1 bg-white" />
      <span className="flex-1 bg-blaze" />
      <span className="flex-1 bg-white" />
    </span>
  );
}
