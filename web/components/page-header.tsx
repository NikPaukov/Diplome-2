import { Eyebrow } from "./eyebrow";

/** Title block of a page: optional eyebrow, the h1, a lede and one action on the right. */
export function PageHeader({
  eyebrow,
  title,
  lede,
  action,
}: {
  eyebrow?: React.ReactNode;
  title: React.ReactNode;
  lede?: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
      <div className="flex min-w-0 flex-col gap-1.5">
        {eyebrow && <Eyebrow>{eyebrow}</Eyebrow>}
        <h1 className="break-words text-[2rem] leading-[1.1] tracking-[-0.02em] sm:text-[2.5rem]">
          {title}
        </h1>
        {lede && <p className="max-w-prose text-default-500">{lede}</p>}
      </div>
      {action}
    </div>
  );
}
