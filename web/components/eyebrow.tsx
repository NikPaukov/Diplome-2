/** Small uppercase mono label above a heading. Colour via `className` (muted by default). */
export function Eyebrow({
  children,
  className = "text-default-500",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={`font-mono text-[0.8125rem] font-medium uppercase leading-tight tracking-[0.06em] ${className}`}
    >
      {children}
    </span>
  );
}
