// Uniform spatial grid of axis-aligned boxes (buildings, trees, props).
import { clamp } from './util.js';

export class CollisionGrid {
  constructor(cell = 24) {
    this.cell = cell;
    this.map = new Map();
    this.stamp = 1;
    this.boxes = [];
  }
  _key(ix, iz) { return ix * 73856093 ^ iz * 19349663; }
  add(box) {
    // box: {minX,maxX,minZ,maxZ,minY,maxY, kind}
    box._s = 0;
    this.boxes.push(box);
    const c = this.cell;
    for (let ix = Math.floor(box.minX / c); ix <= Math.floor(box.maxX / c); ix++)
      for (let iz = Math.floor(box.minZ / c); iz <= Math.floor(box.maxZ / c); iz++) {
        const k = this._key(ix, iz);
        let arr = this.map.get(k);
        if (!arr) { arr = []; this.map.set(k, arr); }
        arr.push(box);
      }
    return box;
  }
  query(minX, minZ, maxX, maxZ, cb) {
    const s = ++this.stamp, c = this.cell;
    for (let ix = Math.floor(minX / c); ix <= Math.floor(maxX / c); ix++)
      for (let iz = Math.floor(minZ / c); iz <= Math.floor(maxZ / c); iz++) {
        const arr = this.map.get(this._key(ix, iz));
        if (!arr) continue;
        for (let i = 0; i < arr.length; i++) {
          const b = arr[i];
          if (b._s === s) continue;
          b._s = s;
          if (b.maxX < minX || b.minX > maxX || b.maxZ < minZ || b.minZ > maxZ) continue;
          cb(b);
        }
      }
  }

  // Push a circle (on XZ) out of boxes. Returns the strongest contact or null.
  resolveCircle(p, r, y = 0, height = 1.7) {
    let best = null;
    this.query(p.x - r, p.z - r, p.x + r, p.z + r, (b) => {
      if (y >= b.maxY - 0.05 || y + height <= b.minY) return;
      const cx = clamp(p.x, b.minX, b.maxX), cz = clamp(p.z, b.minZ, b.maxZ);
      const dx = p.x - cx, dz = p.z - cz, d2 = dx * dx + dz * dz;
      if (d2 >= r * r) return;
      let nx, nz, pen;
      if (d2 < 1e-9) {
        const l = p.x - b.minX, rr = b.maxX - p.x, t = p.z - b.minZ, bb = b.maxZ - p.z;
        const m = Math.min(l, rr, t, bb);
        if (m === l) { nx = -1; nz = 0; pen = l + r; }
        else if (m === rr) { nx = 1; nz = 0; pen = rr + r; }
        else if (m === t) { nx = 0; nz = -1; pen = t + r; }
        else { nx = 0; nz = 1; pen = bb + r; }
      } else {
        const d = Math.sqrt(d2); nx = dx / d; nz = dz / d; pen = r - d;
      }
      p.x += nx * pen; p.z += nz * pen;
      if (!best || pen > best.pen) best = { nx, nz, pen, box: b };
    });
    return best;
  }

  pointInside(x, y, z, pad = 0) {
    let inside = false;
    this.query(x - pad, z - pad, x + pad, z + pad, (b) => {
      if (inside) return;
      if (x > b.minX - pad && x < b.maxX + pad && z > b.minZ - pad && z < b.maxZ + pad && y > b.minY && y < b.maxY + pad) inside = true;
    });
    return inside;
  }

  // 3D ray vs boxes using a DDA walk over grid cells. dir need not be normalised; t is in dir units.
  raycast(ox, oy, oz, dx, dy, dz, maxT) {
    const c = this.cell;
    let ix = Math.floor(ox / c), iz = Math.floor(oz / c);
    const stepX = dx > 0 ? 1 : -1, stepZ = dz > 0 ? 1 : -1;
    const tDX = dx !== 0 ? Math.abs(c / dx) : Infinity;
    const tDZ = dz !== 0 ? Math.abs(c / dz) : Infinity;
    let tMaxX = dx !== 0 ? (dx > 0 ? (ix + 1) * c - ox : ox - ix * c) / Math.abs(dx) : Infinity;
    let tMaxZ = dz !== 0 ? (dz > 0 ? (iz + 1) * c - oz : oz - iz * c) / Math.abs(dz) : Infinity;
    const s = ++this.stamp;
    let best = maxT, hit = null;
    let t = 0, guard = 0;
    while (t <= best && guard++ < 400) {
      const arr = this.map.get(this._key(ix, iz));
      if (arr) {
        for (let i = 0; i < arr.length; i++) {
          const b = arr[i];
          if (b._s === s) continue;
          b._s = s;
          const r = rayBox(ox, oy, oz, dx, dy, dz, b);
          if (r && r.t < best && r.t >= 0) { best = r.t; hit = { t: r.t, nx: r.nx, ny: r.ny, nz: r.nz, box: b }; }
        }
      }
      if (tMaxX < tMaxZ) { t = tMaxX; tMaxX += tDX; ix += stepX; }
      else { t = tMaxZ; tMaxZ += tDZ; iz += stepZ; }
    }
    return hit;
  }

  segmentBlocked(ax, ay, az, bx, by, bz) {
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    const h = this.raycast(ax, ay, az, dx, dy, dz, 1);
    return !!h;
  }
}

export function rayBox(ox, oy, oz, dx, dy, dz, b) {
  let tmin = -Infinity, tmax = Infinity, nx = 0, ny = 0, nz = 0;
  // X
  if (Math.abs(dx) < 1e-12) { if (ox < b.minX || ox > b.maxX) return null; }
  else {
    let t1 = (b.minX - ox) / dx, t2 = (b.maxX - ox) / dx, n = -1;
    if (t1 > t2) { const tt = t1; t1 = t2; t2 = tt; n = 1; }
    if (t1 > tmin) { tmin = t1; nx = n; ny = 0; nz = 0; }
    if (t2 < tmax) tmax = t2;
  }
  if (Math.abs(dy) < 1e-12) { if (oy < b.minY || oy > b.maxY) return null; }
  else {
    let t1 = (b.minY - oy) / dy, t2 = (b.maxY - oy) / dy, n = -1;
    if (t1 > t2) { const tt = t1; t1 = t2; t2 = tt; n = 1; }
    if (t1 > tmin) { tmin = t1; nx = 0; ny = n; nz = 0; }
    if (t2 < tmax) tmax = t2;
  }
  if (Math.abs(dz) < 1e-12) { if (oz < b.minZ || oz > b.maxZ) return null; }
  else {
    let t1 = (b.minZ - oz) / dz, t2 = (b.maxZ - oz) / dz, n = -1;
    if (t1 > t2) { const tt = t1; t1 = t2; t2 = tt; n = 1; }
    if (t1 > tmin) { tmin = t1; nx = 0; ny = 0; nz = n; }
    if (t2 < tmax) tmax = t2;
  }
  if (tmax < tmin || tmax < 0) return null;
  if (tmin < 0) return { t: 0, nx: 0, ny: 1, nz: 0 }; // started inside
  return { t: tmin, nx, ny, nz };
}
