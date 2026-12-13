export function bindCandidateKeyboard(root: HTMLElement, onClose: () => void) {
  const listener = (event: KeyboardEvent) => {
    if (
      event.key === "Escape" &&
      !event.isComposing &&
      !event.defaultPrevented
    ) {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey)
      return;
    const rows = [
      ...root.querySelectorAll("[data-candidate-id]"),
    ] as HTMLElement[];
    const index = rows.findIndex((row) =>
      row.contains(root.ownerDocument?.activeElement ?? null),
    );
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const next =
        rows[
          Math.max(
            0,
            Math.min(
              rows.length - 1,
              index + (event.key === "ArrowDown" ? 1 : -1),
            ),
          )
        ];
      next?.querySelector<HTMLElement>("button,select")?.focus();
      event.preventDefault();
    }
  };
  root.addEventListener("keydown", listener);
  return () => root.removeEventListener("keydown", listener);
}
