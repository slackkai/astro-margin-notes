/**
 * Keyboard and pointer status readout for the dailies heatmap.
 * Updates the live status region on focus and hover of active day links so
 * keyboard users receive the same date and entry-count feedback as pointer users.
 */
export function mountHeatmap(root) {
  if (!root) return () => {};
  const containers = root.matches?.('[data-heat-root]')
    ? [root]
    : [...root.querySelectorAll('[data-heat-root]')];
  if (containers.length === 0) return () => {};

  const cleanups = [];

  for (const heat of containers) {
    const status = heat.querySelector('[data-heat-status]');
    const links = [...heat.querySelectorAll('a.cell[data-readout]')];
    if (!status || links.length === 0) continue;

    const show = (el) => {
      const text = el?.dataset?.readout ?? '';
      if (status.textContent !== text) status.textContent = text;
    };

    const restoreFocusedOrClear = () => {
      const doc = heat.ownerDocument;
      const active = doc?.activeElement;
      if (active && heat.contains(active) && active.matches?.('a.cell[data-readout]')) {
        show(active);
      } else if (status.textContent !== '') {
        status.textContent = '';
      }
    };

    for (const link of links) {
      const onShow = () => show(link);
      const onBlur = (event) => {
        const next = event.relatedTarget;
        if (next && heat.contains(next) && next.matches?.('a.cell[data-readout]')) return;
        if (status.textContent !== '') status.textContent = '';
      };
      link.addEventListener('focus', onShow);
      link.addEventListener('mouseenter', onShow);
      link.addEventListener('mouseleave', restoreFocusedOrClear);
      link.addEventListener('blur', onBlur);
      cleanups.push(() => {
        link.removeEventListener('focus', onShow);
        link.removeEventListener('mouseenter', onShow);
        link.removeEventListener('mouseleave', restoreFocusedOrClear);
        link.removeEventListener('blur', onBlur);
      });
    }
  }

  return () => {
    for (const cleanup of cleanups) cleanup();
    cleanups.length = 0;
  };
}
