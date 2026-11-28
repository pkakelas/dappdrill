/**
 * "The button said": tells of every click in the page and the accessible label of what was clicked, so a
 * wallet request can be set beside the button that led to it. Runs inside the page, so it must stay
 * self-contained: no imports, no closures over module scope.
 */
export function watchClicks(report: (label: string | undefined) => void): void {
  function labelOf(el: Element): string | undefined {
    const target =
      el.closest("button, a, [role=button], [role=link], [role=menuitem], [role=option], [role=tab], input[type=submit], input[type=button], label, summary") ?? el;
    const aria = target.getAttribute("aria-label");
    if (aria?.trim()) return aria.trim();
    const by = target.getAttribute("aria-labelledby");
    if (by) {
      const text = by
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent?.trim() ?? "")
        .join(" ")
        .trim();
      if (text) return text;
    }
    if (target instanceof HTMLInputElement) return target.value || target.placeholder || undefined;
    const text = ((target as HTMLElement).innerText ?? target.textContent ?? "").replace(/\s+/g, " ").trim();
    return (text || target.getAttribute("title") || undefined)?.slice(0, 120);
  }
  document.addEventListener(
    "pointerdown",
    (ev) => {
      const el = ev.target instanceof Element ? ev.target : null;
      if (el) report(labelOf(el));
    },
    true,
  );
}
