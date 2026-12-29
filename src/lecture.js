const ROOM_RE = /^[A-Z0-9]{4,12}$/;

export function sanitizeRoomCode(raw) {
  const code = String(raw ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  return ROOM_RE.test(code) ? code : null;
}

export function generateRoomCode(rng = Math.random) {
  return String(Math.floor(1000 + rng() * 9000));
}

export function buildWsUrl(locationLike, room, role, serverOverride = '') {
  const params = new URLSearchParams({ room, role });
  const raw = String(serverOverride ?? '').trim();
  if (raw) {
    const withScheme = /^[a-z]+:\/\//i.test(raw) ? raw : `http://${raw}`;
    const parsed = new URL(withScheme);
    const proto = parsed.protocol === 'https:' || parsed.protocol === 'wss:' ? 'wss:' : 'ws:';
    const basePath = parsed.pathname.replace(/\/+$/, '');
    return `${proto}//${parsed.host}${basePath}/ws?${params.toString()}`;
  }
  const proto = locationLike.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${locationLike.host}/ws?${params.toString()}`;
}

export function buildJoinUrl(originOrLocation, room, role = 'pad', basePath = '/') {
  const origin = typeof originOrLocation === 'string' ? originOrLocation : originOrLocation.origin;
  const url = new URL(basePath || '/', origin);
  url.searchParams.set('room', room);
  url.searchParams.set('role', role);
  return url.toString();
}

export function isLocalHostName(hostname) {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
}

/** Fit a page of `sourceAspect` (width / height) centered inside `canvasWidth × canvasHeight`. */
export function fitAspectRect(canvasWidth, canvasHeight, sourceAspect) {
  if (!sourceAspect || sourceAspect <= 0 || !canvasWidth || !canvasHeight) {
    return { x: 0, y: 0, w: canvasWidth, h: canvasHeight };
  }
  const boxAspect = canvasWidth / canvasHeight;
  if (boxAspect > sourceAspect) {
    const w = canvasHeight * sourceAspect;
    return { x: (canvasWidth - w) / 2, y: 0, w, h: canvasHeight };
  }
  const h = canvasWidth / sourceAspect;
  return { x: 0, y: (canvasHeight - h) / 2, w: canvasWidth, h };
}

/** Clamp a zoomed pad viewport ({ x, y, zoom }) so it stays inside the 0..1 page. */
export function clampViewport(vp) {
  const zoom = Math.min(4, Math.max(1, Number(vp?.zoom) || 1));
  const maxOffset = 1 - 1 / zoom;
  const x = Math.min(maxOffset, Math.max(0, Number(vp?.x) || 0));
  const y = Math.min(maxOffset, Math.max(0, Number(vp?.y) || 0));
  return { x, y, zoom };
}

/** Convert a 0..1 point inside the visible fit rect to a 0..1 page coordinate under `vp`. */
export function localToPage(local, vp) {
  const v = clampViewport(vp);
  return {
    x: Math.min(1, Math.max(0, v.x + local.x / v.zoom)),
    y: Math.min(1, Math.max(0, v.y + local.y / v.zoom)),
  };
}

/** Compute the scaled full-page render rectangle inside `fit` for a zoomed viewport `vp`. */
export function viewportRenderRect(fit, vp) {
  const v = clampViewport(vp);
  const w = fit.w * v.zoom;
  const h = fit.h * v.zoom;
  return {
    x: fit.x - v.x * w,
    y: fit.y - v.y * h,
    w,
    h,
  };
}
