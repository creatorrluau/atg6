// Lightweight geometry builder for merging thousands of quads into one mesh.
import * as THREE from 'three';

const _c = new THREE.Color();

export class GeoBuilder {
  constructor() { this.pos = []; this.nor = []; this.uv = []; this.col = []; this.idx = []; this.n = 0; }

  quad(a, b, c, d, uvs, color) {
    // a,b,c,d: [x,y,z] counter-clockwise as seen from the front
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    const pts = [a, b, c, d];
    for (let i = 0; i < 4; i++) {
      this.pos.push(pts[i][0], pts[i][1], pts[i][2]);
      this.nor.push(nx, ny, nz);
      this.uv.push(uvs[i * 2], uvs[i * 2 + 1]);
      this.col.push(color.r, color.g, color.b);
    }
    const n = this.n;
    this.idx.push(n, n + 1, n + 2, n, n + 2, n + 3);
    this.n += 4;
  }

  tri(a, b, c, uvs, color) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    const pts = [a, b, c];
    for (let i = 0; i < 3; i++) {
      this.pos.push(pts[i][0], pts[i][1], pts[i][2]);
      this.nor.push(nx, ny, nz);
      this.uv.push(uvs[i * 2], uvs[i * 2 + 1]);
      this.col.push(color.r, color.g, color.b);
    }
    const n = this.n;
    this.idx.push(n, n + 1, n + 2);
    this.n += 3;
  }

  // Four walls of a box with world-scaled UVs.
  walls(x0, x1, z0, z1, y0, y1, uS, vS, uOff, vOff, color, vBase = y0) {
    const v0 = (y0 - vBase) / vS + vOff, v1 = (y1 - vBase) / vS + vOff;
    const w = x1 - x0, d = z1 - z0;
    let u = uOff;
    // south (+z)
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [u, v0, u + w / uS, v0, u + w / uS, v1, u, v1], color);
    u += w / uS;
    // east (+x)
    this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [u, v0, u + d / uS, v0, u + d / uS, v1, u, v1], color);
    u += d / uS;
    // north (-z)
    this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [u, v0, u + w / uS, v0, u + w / uS, v1, u, v1], color);
    u += w / uS;
    // west (-x)
    this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [u, v0, u + d / uS, v0, u + d / uS, v1, u, v1], color);
  }

  top(x0, x1, z0, z1, y, uvScale, color) {
    const s = uvScale;
    this.quad([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], [x0 / s, z1 / s, x1 / s, z1 / s, x1 / s, z0 / s, x0 / s, z0 / s], color);
  }

  box(x0, x1, z0, z1, y0, y1, uvScale, color) {
    this.walls(x0, x1, z0, z1, y0, y1, uvScale, uvScale, 0, 0, color);
    this.top(x0, x1, z0, z1, y1, uvScale, color);
  }

  // Pitched roof on top of box at height y with ridge height rh.
  pitched(x0, x1, z0, z1, y, rh, color, s = 3) {
    if (x1 - x0 >= z1 - z0) {
      const zm = (z0 + z1) / 2, yt = y + rh;
      this.quad([x0, y, z1], [x1, y, z1], [x1, yt, zm], [x0, yt, zm], [0, 0, (x1 - x0) / s, 0, (x1 - x0) / s, 1, 0, 1], color);
      this.quad([x1, y, z0], [x0, y, z0], [x0, yt, zm], [x1, yt, zm], [0, 0, (x1 - x0) / s, 0, (x1 - x0) / s, 1, 0, 1], color);
      this.tri([x1, y, z1], [x1, y, z0], [x1, yt, zm], [0, 0, 1, 0, 0.5, 0.5], color);
      this.tri([x0, y, z0], [x0, y, z1], [x0, yt, zm], [0, 0, 1, 0, 0.5, 0.5], color);
    } else {
      const xm = (x0 + x1) / 2, yt = y + rh;
      this.quad([x1, y, z1], [x1, y, z0], [xm, yt, z0], [xm, yt, z1], [0, 0, (z1 - z0) / s, 0, (z1 - z0) / s, 1, 0, 1], color);
      this.quad([x0, y, z0], [x0, y, z1], [xm, yt, z1], [xm, yt, z0], [0, 0, (z1 - z0) / s, 0, (z1 - z0) / s, 1, 0, 1], color);
      this.tri([x0, y, z1], [x1, y, z1], [xm, yt, z1], [0, 0, 1, 0, 0.5, 0.5], color);
      this.tri([x1, y, z0], [x0, y, z0], [xm, yt, z0], [0, 0, 1, 0, 0.5, 0.5], color);
    }
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.n > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    return g;
  }
}

export function col(hex) { return _c.set(hex).clone(); }
