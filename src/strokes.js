export class Strokes {
  list = [];
  #active = null;
  #remoteActive = new Map();

  /** Add a smoothed point, starting a new stroke if the pen was up. */
  draw(p, colour, width, smoothing = 0.5, erase = false, widthRatio = null) {
    if (!this.#active) {
      this.#active = erase ? { colour, width, erase: true, points: [p] } : { colour, width, points: [p] };
      if (widthRatio != null) this.#active.widthRatio = widthRatio;
      this.list.push(this.#active);
      return { started: true, point: p, stroke: this.#active };
    }
    const last = this.#active.points.at(-1);
    const next = {
      x: last.x * smoothing + p.x * (1 - smoothing),
      y: last.y * smoothing + p.y * (1 - smoothing),
    };
    this.#active.points.push(next);
    return { started: false, point: next, stroke: this.#active };
  }

  startRemote(id, p, colour, widthRatio, erase = false) {
    const stroke = erase
      ? { colour, width: 4, widthRatio, erase: true, points: [p] }
      : { colour, width: 4, widthRatio, points: [p] };
    this.#remoteActive.set(id, stroke);
    this.list.push(stroke);
    return stroke;
  }

  addRemotePoint(id, p) {
    const stroke = this.#remoteActive.get(id);
    if (!stroke) return;
    stroke.points.push(p);
  }

  endRemote(id) {
    this.#remoteActive.delete(id);
  }

  replaceAll(items) {
    this.lift();
    this.#remoteActive.clear();
    this.list = Array.isArray(items)
      ? items
        .filter((s) => s && Array.isArray(s.points) && s.points.length > 0)
        .map((s) => ({
          colour: typeof s.colour === 'string' ? s.colour : '#14213d',
          width: Number.isFinite(s.width) ? s.width : 4,
          ...(Number.isFinite(s.widthRatio) ? { widthRatio: s.widthRatio } : {}),
          ...(s.erase ? { erase: true } : {}),
          points: s.points.map((pt) => ({ x: Number(pt.x) || 0, y: Number(pt.y) || 0 })),
        }))
      : [];
  }

  lift() { this.#active = null; }
  replaceLastPoints(points) {
    const last = this.list.at(-1);
    if (!last || last.erase || !Array.isArray(points) || !points.length) return false;
    last.points = points.map((pt) => ({ x: Number(pt.x) || 0, y: Number(pt.y) || 0 }));
    return true;
  }
  undo() { this.lift(); this.#remoteActive.clear(); this.list.pop(); }
  clear() { this.lift(); this.#remoteActive.clear(); this.list = []; }

  render(ctx, viewRect = null) {
    const x = viewRect ? viewRect.x : 0;
    const y = viewRect ? viewRect.y : 0;
    const w = viewRect ? viewRect.w : ctx.canvas.width;
    const h = viewRect ? viewRect.h : ctx.canvas.height;
    ctx.save();
    ctx.lineCap = ctx.lineJoin = 'round';
    for (const s of this.list) {
      const pts = s.points;
      if (!pts.length) continue;
      ctx.globalCompositeOperation = s.erase ? 'destination-out' : 'source-over';
      ctx.strokeStyle = s.colour;
      ctx.lineWidth = s.widthRatio != null ? Math.max(1, s.widthRatio * h) : s.width;
      ctx.beginPath();
      const x0 = x + pts[0].x * w;
      const y0 = y + pts[0].y * h;
      if (pts.length === 1) {
        ctx.moveTo(x0, y0);
        ctx.lineTo(x0, y0);
      } else if (pts.length === 2) {
        ctx.moveTo(x0, y0);
        ctx.lineTo(x + pts[1].x * w, y + pts[1].y * h);
      } else {
        ctx.moveTo(x0, y0);
        for (let i = 1; i < pts.length - 1; i++) {
          const cx = x + pts[i].x * w;
          const cy = y + pts[i].y * h;
          const nx = x + pts[i + 1].x * w;
          const ny = y + pts[i + 1].y * h;
          ctx.quadraticCurveTo(cx, cy, (cx + nx) / 2, (cy + ny) / 2);
        }
        const last = pts.at(-1);
        ctx.lineTo(x + last.x * w, y + last.y * h);
      }
      ctx.stroke();
    }
    ctx.restore();
  }
}
