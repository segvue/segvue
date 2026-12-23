/**
 * Calls `onWidth` when the element's width changes, at most once per frame.
 *
 * Resizing a chart inside the ResizeObserver callback changes layout while the
 * browser is still delivering notifications, which makes Chrome report
 * "ResizeObserver loop completed with undelivered notifications". So the
 * resize is moved to the next animation frame, and height-only changes (such
 * as the legend wrapping onto another line) are ignored.
 */
export function observeWidth(el: Element, onWidth: (width: number) => void): () => void {
  let last = -1;
  let frame = 0;
  const observer = new ResizeObserver((entries) => {
    const entry = entries[entries.length - 1];
    if (!entry) return;
    const width = Math.floor(entry.contentRect.width);
    if (width <= 0 || width === last) return;
    last = width;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      frame = 0;
      onWidth(width);
    });
  });
  observer.observe(el);
  return () => {
    observer.disconnect();
    cancelAnimationFrame(frame);
  };
}
