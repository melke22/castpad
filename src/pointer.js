/** Map a client pointer position to normalized 0..1 coordinates inside an object-fit: contain canvas. */
export function clientToCanvasPoint(clientX, clientY, rect, canvasWidth, canvasHeight) {
  if (!rect.width || !rect.height || !canvasWidth || !canvasHeight) return { x: 0, y: 0 };
  const canvasRatio = canvasWidth / canvasHeight;
  const boxRatio = rect.width / rect.height;
  let renderW = rect.width;
  let renderH = rect.height;
  let offsetX = 0;
  let offsetY = 0;
  if (boxRatio > canvasRatio) {
    renderW = rect.height * canvasRatio;
    offsetX = (rect.width - renderW) / 2;
  } else {
    renderH = rect.width / canvasRatio;
    offsetY = (rect.height - renderH) / 2;
  }
  return {
    x: Math.min(1, Math.max(0, (clientX - rect.left - offsetX) / renderW)),
    y: Math.min(1, Math.max(0, (clientY - rect.top - offsetY) / renderH)),
  };
}

/** Return false when a mouse or stylus is hovering (not actively pressed against the surface). */
export function isPointerContactActive(pointerType, buttons, pressure = 0) {
  if (pointerType === 'mouse') return (buttons & 1) !== 0;
  if (pointerType === 'pen') return (buttons & 1) !== 0 || pressure > 0;
  return true;
}

