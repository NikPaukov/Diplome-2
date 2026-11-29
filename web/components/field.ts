// Text fields and selects look like the secondary button: surface fill and the control border.
export const field = {
  variant: "bordered",
  classNames: { inputWrapper: "bg-content1 border-default-300" },
} as const;

export const selectField = {
  variant: "bordered",
  classNames: { trigger: "bg-content1 border-default-300" },
} as const;

// The unselected radio ring needs the stronger border to stay visible (3:1).
export const radio = { wrapper: "border-default-400" } as const;
