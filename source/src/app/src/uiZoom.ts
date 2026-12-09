type ZoomApi = {
  zoomIn?: () => void;
  zoomOut?: () => void;
};

export function installUiZoomShortcuts(): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.isComposing) return;

    const api = (window as unknown as { api?: ZoomApi }).api;
    const enlarge = event.key === '=' || event.key === '+' || event.code === 'NumpadAdd';
    const shrink = event.key === '-' || event.code === 'NumpadSubtract';
    const action = enlarge ? api?.zoomIn : shrink ? api?.zoomOut : undefined;
    if (!action) return;

    event.preventDefault();
    event.stopImmediatePropagation();
    action();
  };

  window.addEventListener('keydown', onKeyDown, true);
  return () => window.removeEventListener('keydown', onKeyDown, true);
}
