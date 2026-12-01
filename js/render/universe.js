// The universe view: a spiral disc of 1000 planets, dust, nebulae and a
// glowing core. Owned planets wear a ring in their faction's colour. Fleets
// glide along their current leg in real time. Your own fleets also show
// their full route ahead; rival fleets show only a fading trail behind.
import * as THREE from 'three';
import { MapControls } from 'three/addons/controls/MapControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { PLANET_TYPES, FACTIONS, HOUR } from '../game/data.js';
import { rng } from '../game/rng.js';
import { planetTexture } from './planet-texture.js';

const H_SCALE = 0.6;
export const toWorld = (p) => new THREE.Vector3(p.x, (p.h || 0) * H_SCALE, p.y);
export const planetRadius = (gp) => 0.5 + 0.42 * gp.size;

function glowTexture(inner = 'rgba(255,255,255,1)', mid = 'rgba(255,255,255,0.35)') {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, inner); gr.addColorStop(0.25, mid); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function cloudTexture(seed) {
  const r = rng(seed);
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  for (let i = 0; i < 26; i++) {
    const x = 128 + r.range(-70, 70), y = 128 + r.range(-70, 70), rad = r.range(30, 95);
    const gr = g.createRadialGradient(x, y, 0, x, y, rad);
    gr.addColorStop(0, `rgba(255,255,255,${r.range(0.08, 0.2)})`); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class UniverseView {
  constructor(container, G, { onPick, onHover, now, lowFx = false } = {}) {
    this.G = G;
    this.container = container;
    this.onPick = onPick || (() => {});
    this.onHover = onHover || (() => {});
    this.now = now || (() => Date.now());
    this.data = { pub: null, priv: null, mySlot: -1 };
    this.selected = null;
    this.hover = null;
    this.previewPath = null;
    this.fleetObjs = new Map();
    this.focusGoal = null;

    const renderer = this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.setClearColor(0x02030a, 1);
    container.appendChild(renderer.domElement);

    const scene = this.scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x02030a, 0.0009);
    const cam = this.camera = new THREE.PerspectiveCamera(50, container.clientWidth / container.clientHeight, 0.1, 6000);
    cam.position.set(0, 260, 260);
    const ctl = this.controls = new MapControls(cam, renderer.domElement);
    ctl.enableDamping = true; ctl.dampingFactor = 0.08;
    ctl.minDistance = 6; ctl.maxDistance = 650;
    ctl.maxPolarAngle = Math.PI * 0.47;
    ctl.zoomSpeed = 1.2;
    ctl.screenSpacePanning = false;
    ctl.addEventListener('start', () => { this.focusGoal = null; });

    scene.add(new THREE.AmbientLight(0x8090b0, 0.55));
    const core = new THREE.PointLight(0xfff0d8, 3.2, 0, 0);
    scene.add(core);
    const fill = new THREE.DirectionalLight(0x8899ff, 0.35);
    fill.position.set(-1, 2, 1);
    scene.add(fill);

    this.glowTex = glowTexture();
    this.buildBackdrop();
    this.buildPlanets();
    this.buildMarkers();

    this.labels = document.createElement('div');
    this.labels.className = 'labels';
    container.appendChild(this.labels);
    this.labelPool = [];

    this.composer = null;
    if (!lowFx) {
      const comp = this.composer = new EffectComposer(renderer);
      comp.addPass(new RenderPass(scene, cam));
      this.bloom = new UnrealBloomPass(new THREE.Vector2(container.clientWidth, container.clientHeight), 0.7, 0.5, 0.42);
      comp.addPass(this.bloom);
      comp.addPass(new OutputPass());
    }

    this.bindInput();
    window.addEventListener('resize', () => this.resize());
    this.clock = new THREE.Clock();
    renderer.setAnimationLoop(() => this.frame());
  }

  // ------------------------------------------------------------ static scenery
  buildBackdrop() {
    const r = rng(`backdrop-${this.G.seed}`);
    const R = this.G.radius;
    // distant stars
    {
      const n = 7000, pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        const u = r() * 2 - 1, th = r() * Math.PI * 2, rad = r.range(1500, 2600), s = Math.sqrt(1 - u * u);
        pos.set([rad * s * Math.cos(th), rad * u, rad * s * Math.sin(th)], i * 3);
        const c = new THREE.Color().setHSL(r.range(0.55, 0.7) - (r() < 0.2 ? 0.5 : 0), r.range(0.2, 0.7), r.range(0.55, 0.95));
        col.set([c.r, c.g, c.b], i * 3);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      this.scene.add(new THREE.Points(g, new THREE.PointsMaterial({ size: 1.6, sizeAttenuation: false, vertexColors: true, fog: false })));
    }
    // galactic dust in spiral arms
    {
      const n = 26000, pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
      const inner = new THREE.Color(0xffd9a0), outer = new THREE.Color(0x6f7dff), pink = new THREE.Color(0xd96bff);
      for (let i = 0; i < n; i++) {
        const arm = i % 4;
        const t = Math.pow(r(), 0.8);
        const rad = 6 + t * R * 1.08;
        const ang = arm * Math.PI / 2 + t * 5.2 + r.range(-0.35, 0.35) * (1.2 - t);
        const spread = r.range(-1, 1) * (4 + rad * 0.08);
        const x = Math.cos(ang) * rad + Math.cos(ang + Math.PI / 2) * spread;
        const z = Math.sin(ang) * rad + Math.sin(ang + Math.PI / 2) * spread;
        const y = r.range(-1, 1) * (6 * (1 - t) + 1.5);
        pos.set([x, y, z], i * 3);
        const c = inner.clone().lerp(outer, Math.min(1, t * 1.3)).lerp(pink, r() < 0.15 ? 0.5 : 0);
        col.set([c.r, c.g, c.b], i * 3);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      this.dust = new THREE.Points(g, new THREE.PointsMaterial({ size: 2.2, map: this.glowTex, vertexColors: true, transparent: true, opacity: 0.22, depthWrite: false, blending: THREE.AdditiveBlending }));
      this.scene.add(this.dust);
    }
    // the core
    const coreMat = new THREE.SpriteMaterial({ map: glowTexture('rgba(255,240,215,1)', 'rgba(255,190,120,0.35)'), color: 0xffe2b8, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const core = new THREE.Sprite(coreMat);
    core.scale.set(90, 90, 1);
    this.scene.add(core);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, color: 0x8a6cff, transparent: true, opacity: 0.08, depthWrite: false, blending: THREE.AdditiveBlending }));
    halo.scale.set(420, 420, 1);
    this.scene.add(halo);
    // nebulae
    const nebColors = [0x7a3cff, 0x2bb7c9, 0xff4fa3, 0x3f6bff, 0x9b4dff];
    for (let i = 0; i < 14; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: cloudTexture(`neb${i}-${this.G.seed}`), color: r.pick(nebColors), transparent: true, opacity: r.range(0.07, 0.15), depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
      const ang = r.range(0, Math.PI * 2), rad = r.range(R * 0.5, R * 1.5);
      s.position.set(Math.cos(ang) * rad, r.range(-90, -30), Math.sin(ang) * rad);
      const sc = r.range(140, 320);
      s.scale.set(sc, sc * r.range(0.5, 0.9), 1);
      this.scene.add(s);
    }
  }

  buildPlanets() {
    const G = this.G, n = G.planets.length;
    const geo = new THREE.SphereGeometry(1, 20, 14);
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0.05 });
    const mesh = this.planetMesh = new THREE.InstancedMesh(geo, mat, n);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
    const gpos = new Float32Array(n * 3), gcol = new Float32Array(n * 3), gsize = new Float32Array(n);
    this.pos = G.planets.map(toWorld);
    G.planets.forEach((gp, i) => {
      const s = planetRadius(gp);
      m.compose(this.pos[i], q, new THREE.Vector3(s, s, s));
      mesh.setMatrixAt(i, m);
      c.set(PLANET_TYPES[gp.type].color);
      mesh.setColorAt(i, c);
      gpos.set([this.pos[i].x, this.pos[i].y, this.pos[i].z], i * 3);
      gcol.set([c.r, c.g, c.b], i * 3);
      gsize[i] = s;
    });
    mesh.instanceMatrix.needsUpdate = true;
    this.scene.add(mesh);
    // soft glows so planets read from far away
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(gpos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(gcol, 3));
    this.planetGlow = new THREE.Points(g, new THREE.PointsMaterial({ size: 5.5, map: this.glowTex, vertexColors: true, transparent: true, opacity: 0.75, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.scene.add(this.planetGlow);
  }

  buildMarkers() {
    const n = this.G.planets.length;
    const ringGeo = new THREE.RingGeometry(1.5, 1.82, 64).rotateX(-Math.PI / 2);
    const mk = (opacity) => {
      const mesh = new THREE.InstancedMesh(ringGeo, new THREE.MeshBasicMaterial({ transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }), n);
      mesh.count = 0;
      mesh.frustumCulled = false;
      this.scene.add(mesh);
      return mesh;
    };
    this.ownRings = mk(1);
    this.otherRings = mk(0.9);
    const natGeo = new THREE.RingGeometry(1.3, 1.4, 48).rotateX(-Math.PI / 2);
    this.natRings = new THREE.InstancedMesh(natGeo, new THREE.MeshBasicMaterial({ color: 0x9aa3b5, transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false }), n);
    this.natRings.count = 0;
    this.natRings.frustumCulled = false;
    this.scene.add(this.natRings);

    const selGeo = new THREE.RingGeometry(2.05, 2.2, 64, 1, 0, Math.PI * 1.6).rotateX(-Math.PI / 2);
    this.selRing = new THREE.Mesh(selGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, side: THREE.DoubleSide, depthWrite: false, fog: false }));
    this.selRing.visible = false;
    this.scene.add(this.selRing);
    this.hoverRing = new THREE.Mesh(new THREE.RingGeometry(2.0, 2.1, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xbfd4ff, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false, fog: false }));
    this.hoverRing.visible = false;
    this.scene.add(this.hoverRing);

    // the selected planet gets a detailed surface and an atmosphere
    this.detail = new THREE.Mesh(new THREE.SphereGeometry(1.004, 64, 40), new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0.02 }));
    this.detail.visible = false;
    this.scene.add(this.detail);
    this.atmo = new THREE.Mesh(new THREE.SphereGeometry(1.16, 48, 32), new THREE.ShaderMaterial({
      uniforms: { c: { value: new THREE.Color(0x66aaff) }, strength: { value: 1 } },
      vertexShader: 'varying vec3 vN; varying vec3 vV; void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0); vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }',
      fragmentShader: 'uniform vec3 c; uniform float strength; varying vec3 vN; varying vec3 vV; void main(){ float f = pow(1.0 - abs(dot(vN, vV)), 2.6); gl_FragColor = vec4(c * f * 1.6 * strength, f * strength); }',
      transparent: true, blending: THREE.AdditiveBlending, side: THREE.BackSide, depthWrite: false,
    }));
    this.atmo.visible = false;
    this.scene.add(this.atmo);
    this.texCache = new Map();

    this.routeGroup = new THREE.Group();
    this.scene.add(this.routeGroup);
    this.previewLine = null;
  }

  // ------------------------------------------------------------ data
  setData({ pub, priv, mySlot }) {
    this.data = { pub, priv, mySlot };
    this.updateRings();
    this.updateRoutes();
  }

  slotColor(slot) {
    const p = this.data.pub && this.data.pub.players && this.data.pub.players[slot];
    return p ? p.color : (FACTIONS[slot] ? FACTIONS[slot].color : '#ffffff');
  }

  updateRings(k = this.ringK || 1) {
    this.ringK = k;
    const pub = this.data.pub;
    if (!pub) return;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.32, 0, 0.12)), c = new THREE.Color();
    let a = 0, b = 0, nn = 0;
    pub.own.forEach((slot, i) => {
      if (slot < 0) return;
      const s = Math.max(planetRadius(this.G.planets[i]), k);
      m.compose(this.pos[i], q, new THREE.Vector3(s, s, s));
      c.set(this.slotColor(slot)).multiplyScalar(0.62);
      if (slot === this.data.mySlot) { this.ownRings.setMatrixAt(a, m); this.ownRings.setColorAt(a, c); a++; } else { this.otherRings.setMatrixAt(b, m); this.otherRings.setColorAt(b, c); b++; }
    });
    for (const i of pub.nat || []) {
      const s = Math.max(planetRadius(this.G.planets[i]), Math.min(k * 0.45, 2.2));
      m.compose(this.pos[i], q, new THREE.Vector3(s, s, s));
      this.natRings.setMatrixAt(nn++, m);
    }
    for (const [mesh, count] of [[this.ownRings, a], [this.otherRings, b], [this.natRings, nn]]) {
      mesh.count = count;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  dashedLine(points, color, opacity = 0.7, dash = 1.2) {
    const g = new THREE.BufferGeometry().setFromPoints(points);
    const line = new THREE.Line(g, new THREE.LineDashedMaterial({ color, dashSize: dash, gapSize: dash * 0.8, transparent: true, opacity, depthWrite: false, fog: false }));
    line.computeLineDistances();
    return line;
  }

  updateRoutes() {
    for (const ch of [...this.routeGroup.children]) { this.routeGroup.remove(ch); ch.geometry.dispose(); ch.material.dispose(); }
    const priv = this.data.priv;
    if (!priv) return;
    const col = new THREE.Color(priv.me.color);
    for (const r of priv.routes || []) {
      const pts = r.path.map((i) => this.pos[i].clone().add(new THREE.Vector3(0, -0.4, 0)));
      this.routeGroup.add(this.dashedLine(pts, col, 0.28, 0.6));
    }
  }

  setPreviewPath(path) {
    if (this.previewLine) { this.scene.remove(this.previewLine); this.previewLine.geometry.dispose(); this.previewLine = null; }
    this.previewPath = path;
    if (path && path.length > 1) {
      this.previewLine = this.dashedLine(path.map((i) => this.pos[i]), 0xffffff, 0.9, 1.0);
      this.scene.add(this.previewLine);
    }
  }

  // ------------------------------------------------------------ fleets
  fleetList(now) {
    const out = [];
    const { pub, priv } = this.data;
    const mine = new Set();
    if (priv) {
      for (const f of priv.fleets || []) {
        mine.add(f.id);
        let li = f.leg;
        while (li < f.legs.length - 1 && now > f.legs[li].arr) li++;
        const leg = f.legs[li];
        const A = this.G.planets[leg.from], B = this.G.planets[leg.to];
        const k = now <= leg.dep ? 0 : Math.min(1, (now - leg.dep) / (leg.arr - leg.dep));
        out.push({ id: f.id, slot: priv.me.slot, mine: true, x: A.x + (B.x - A.x) * k, y: A.y + (B.y - A.y) * k, h: (A.h + (B.h - A.h) * k), dx: B.x - A.x, dy: B.y - A.y, moving: now > leg.dep, traveled: k * Math.hypot(B.x - A.x, B.y - A.y), f, li, sz: f.sz });
      }
    }
    if (pub) {
      const dt = Math.min(Math.max(0, now - pub.t), 3 * 60000) / HOUR;
      for (const b of pub.fleets || []) {
        if (mine.has(b.id)) continue;
        const moving = b.vx !== 0 || b.vy !== 0;
        out.push({ id: b.id, slot: b.o, mine: false, x: b.x + b.vx * dt, y: b.y + b.vy * dt, h: 0, dx: b.vx, dy: b.vy, moving, traveled: 6, sz: b.sz });
      }
    }
    return out;
  }

  makeFleetObj(slot, mine, sz) {
    const g = new THREE.Group();
    const col = new THREE.Color(this.slotColor(slot));
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.42, 1.35, 4).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: col, fog: false }));
    const s = 0.75 + 0.3 * (sz || 1);
    cone.scale.setScalar(s);
    g.add(cone);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, color: col, transparent: true, opacity: mine ? 0.9 : 0.7, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    glow.scale.setScalar(3.2 * s);
    g.add(glow);
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
    tg.setAttribute('color', new THREE.BufferAttribute(new Float32Array([col.r, col.g, col.b, 0, 0, 0]), 3));
    const trail = new THREE.Line(tg, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    trail.frustumCulled = false;
    this.scene.add(trail);
    this.scene.add(g);
    return { g, cone, trail, route: null, routeKey: '', col };
  }

  updateFleets(now) {
    const list = this.fleetList(now);
    const seen = new Set();
    const fk = Math.max(1, this.camera.position.distanceTo(this.controls.target) / 60);
    for (const f of list) {
      seen.add(f.id);
      let o = this.fleetObjs.get(f.id);
      if (!o) { o = this.makeFleetObj(f.slot, f.mine, f.sz); this.fleetObjs.set(f.id, o); }
      const p = new THREE.Vector3(f.x, f.h * H_SCALE + 0.9, f.y);
      o.g.position.copy(p);
      o.g.scale.setScalar(fk);
      const len = Math.hypot(f.dx, f.dy);
      if (len > 0) o.g.rotation.y = Math.atan2(f.dx, f.dy);
      o.data = f;
      // trail behind
      const back = len > 0 ? Math.min(f.traveled, 7) : 0;
      const arr = o.trail.geometry.attributes.position.array;
      arr[0] = p.x; arr[1] = p.y; arr[2] = p.z;
      arr[3] = p.x - (len ? f.dx / len : 0) * back; arr[4] = p.y; arr[5] = p.z - (len ? f.dy / len : 0) * back;
      o.trail.geometry.attributes.position.needsUpdate = true;
      o.trail.visible = f.moving;
      // own fleets: show the route ahead
      if (f.mine) {
        const key = `${f.id}-${f.li}`;
        if (o.routeKey !== key) {
          if (o.route) { this.scene.remove(o.route); o.route.geometry.dispose(); }
          const pts = [p.clone(), ...f.f.path.slice(f.li + 1).map((i) => this.pos[i].clone().add(new THREE.Vector3(0, 0.9, 0)))];
          o.route = this.dashedLine(pts, o.col, 0.65, 0.9);
          this.scene.add(o.route);
          o.routeKey = key;
        } else if (o.route) {
          const a = o.route.geometry.attributes.position.array;
          a[0] = p.x; a[1] = p.y; a[2] = p.z;
          o.route.geometry.attributes.position.needsUpdate = true;
          o.route.computeLineDistances();
        }
      }
    }
    for (const [id, o] of this.fleetObjs) {
      if (seen.has(id)) continue;
      this.scene.remove(o.g); this.scene.remove(o.trail);
      if (o.route) this.scene.remove(o.route);
      o.g.traverse((x) => { if (x.geometry) x.geometry.dispose(); if (x.material) x.material.dispose(); });
      o.trail.geometry.dispose();
      this.fleetObjs.delete(id);
    }
  }

  // ------------------------------------------------------------ selection & camera
  select(id) {
    this.selected = id;
    if (id == null) { this.selRing.visible = this.detail.visible = this.atmo.visible = false; return; }
    const gp = this.G.planets[id], s = planetRadius(gp);
    this.selRing.position.copy(this.pos[id]);
    this.selRing.scale.setScalar(s);
    this.selRing.visible = true;
    let tex = this.texCache.get(id);
    if (!tex) { tex = planetTexture(gp); this.texCache.set(id, tex); }
    this.detail.material.map = tex;
    this.detail.material.needsUpdate = true;
    this.detail.position.copy(this.pos[id]);
    this.detail.scale.setScalar(s);
    this.detail.visible = true;
    const T = PLANET_TYPES[gp.type];
    const atmoCol = { terran: 0x6fb6ff, ocean: 0x4f9dff, jungle: 0x8dffb0, desert: 0xffc68a, arctic: 0xd8f2ff, barren: 0x000000, gasgiant: 0xffd7a0, toxic: 0xd6ff5a, volcanic: 0xff7a3a, molten: 0xff4df7 }[gp.type];
    this.atmo.visible = gp.type !== 'barren';
    this.atmo.material.uniforms.c.value.set(atmoCol || T.color);
    this.atmo.position.copy(this.pos[id]);
    this.atmo.scale.setScalar(s);
  }

  focus(id, distance = 28) {
    const target = this.pos[id].clone();
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    if (dir.y < 0.35) { dir.y = 0.6; dir.normalize(); }
    this.focusGoal = { target, cam: target.clone().add(dir.multiplyScalar(distance)), t: 0 };
  }
  focusPoint(x, y, distance = 120) {
    const target = new THREE.Vector3(x, 0, y);
    this.focusGoal = { target, cam: target.clone().add(new THREE.Vector3(0, distance * 0.8, distance * 0.6)), t: 0 };
  }

  project(v) {
    const p = v.clone().project(this.camera);
    const w = this.renderer.domElement.clientWidth, h = this.renderer.domElement.clientHeight;
    return { x: (p.x + 1) / 2 * w, y: (1 - p.y) / 2 * h, z: p.z, on: p.z < 1 && p.z > -1 };
  }

  pickAt(x, y) {
    let best = null, bd = 22 * 22;
    this.G.planets.forEach((gp, i) => {
      const p = this.project(this.pos[i]);
      if (!p.on) return;
      const d = (p.x - x) ** 2 + (p.y - y) ** 2;
      if (d < bd) { bd = d; best = { planet: i }; }
    });
    let fbd = 14 * 14;
    for (const [id, o] of this.fleetObjs) {
      const p = this.project(o.g.position);
      if (!p.on) continue;
      const d = (p.x - x) ** 2 + (p.y - y) ** 2;
      if (d < fbd && d < bd * 0.6) { fbd = d; best = { fleet: id, data: o.data }; }
    }
    return best;
  }

  bindInput() {
    const el = this.renderer.domElement;
    let down = null;
    el.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; });
    el.addEventListener('pointerup', (e) => {
      if (!down) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      const quick = performance.now() - down.t < 600;
      down = null;
      if (moved > 6 || !quick) return;
      const rect = el.getBoundingClientRect();
      this.onPick(this.pickAt(e.clientX - rect.left, e.clientY - rect.top));
    });
    let last = 0;
    el.addEventListener('pointermove', (e) => {
      const t = performance.now();
      if (t - last < 60 || e.pointerType === 'touch') return;
      last = t;
      const rect = el.getBoundingClientRect();
      const hit = this.pickAt(e.clientX - rect.left, e.clientY - rect.top);
      const id = hit && hit.planet != null ? hit.planet : null;
      if (id !== this.hover) {
        this.hover = id;
        if (id == null) this.hoverRing.visible = false;
        else { this.hoverRing.position.copy(this.pos[id]); this.hoverRing.scale.setScalar(planetRadius(this.G.planets[id])); this.hoverRing.visible = true; }
      }
      this.onHover(hit, e.clientX, e.clientY);
    });
    el.addEventListener('pointerleave', () => { this.hover = null; this.hoverRing.visible = false; this.onHover(null); });
  }

  destroy() {
    this.renderer.setAnimationLoop(null);
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.labels.remove();
    this.disposed = true;
  }

  resize() {
    if (this.disposed) return;
    const w = this.container.clientWidth, h = this.container.clientHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    if (this.composer) { this.composer.setSize(w, h); this.bloom.setSize(w, h); }
  }

  // ------------------------------------------------------------ labels
  updateLabels(now) {
    const { pub, priv } = this.data;
    const camDist = this.camera.position.distanceTo(this.controls.target);
    const want = new Map();
    const add = (i, cls) => { if (!want.has(i)) want.set(i, cls); };
    if (this.selected != null) add(this.selected, 'sel');
    if (this.hover != null) add(this.hover, 'hover');
    if (priv) for (const k of Object.keys(priv.planets || {})) add(+k, 'own');
    if (camDist < 160) {
      const cands = [];
      this.G.planets.forEach((gp, i) => {
        if (want.has(i)) return;
        const d = this.pos[i].distanceTo(this.controls.target);
        if (d < camDist * 0.9) cands.push([i, d]);
      });
      cands.sort((a, b) => a[1] - b[1]);
      for (const [i] of cands.slice(0, 45)) add(i, pub && pub.own[i] >= 0 ? 'held' : '');
    }
    let n = 0;
    const W = this.renderer.domElement.clientWidth, H = this.renderer.domElement.clientHeight;
    for (const [i, cls] of want) {
      const p = this.project(this.pos[i]);
      if (!p.on || p.x < -50 || p.y < -20 || p.x > W + 50 || p.y > H + 20) continue;
      let el = this.labelPool[n];
      if (!el) { el = document.createElement('div'); el.className = 'plabel'; this.labels.appendChild(el); this.labelPool.push(el); }
      const gp = this.G.planets[i];
      const name = (pub && pub.names && pub.names[i]) || gp.name;
      const slot = pub ? pub.own[i] : -1;
      if (el._k !== `${i}${cls}${name}${slot}`) {
        el._k = `${i}${cls}${name}${slot}`;
        el.textContent = name;
        el.className = `plabel ${cls}`;
        el.style.color = slot >= 0 ? this.slotColor(slot) : '';
      }
      const off = 10 + planetRadius(gp) * 260 / Math.max(10, camDist);
      el.style.transform = `translate(${p.x.toFixed(0)}px, ${(p.y + off).toFixed(0)}px) translate(-50%, 0)`;
      el.style.display = '';
      n++;
    }
    // own fleets get a countdown
    if (priv) {
      for (const [, o] of this.fleetObjs) {
        if (!o.data || !o.data.mine) continue;
        const p = this.project(o.g.position);
        if (!p.on) continue;
        let el = this.labelPool[n];
        if (!el) { el = document.createElement('div'); this.labels.appendChild(el); this.labelPool.push(el); }
        const f = o.data.f;
        const eta = f.legs[f.legs.length - 1].arr - now;
        const txt = `${f.mission === 'trade' ? '⇄' : '▸'} ${fmtDur(eta)}`;
        if (el._k !== txt) { el._k = txt; el.textContent = txt; el.className = 'plabel fleet'; el.style.color = priv.me.color; }
        el.style.transform = `translate(${p.x.toFixed(0)}px, ${(p.y - 22).toFixed(0)}px) translate(-50%, 0)`;
        el.style.display = '';
        n++;
      }
    }
    for (let k = n; k < this.labelPool.length; k++) this.labelPool[k].style.display = 'none';
  }

  // ------------------------------------------------------------ frame
  frame() {
    const dt = Math.min(0.05, this.clock.getDelta());
    const t = this.clock.elapsedTime;
    const now = this.now();
    if (this.focusGoal) {
      const g = this.focusGoal;
      g.t += dt;
      const k = 1 - Math.pow(0.0015, dt);
      this.controls.target.lerp(g.target, k);
      this.camera.position.lerp(g.cam, k);
      if (g.t > 4 || (this.controls.target.distanceTo(g.target) < 0.02 && this.camera.position.distanceTo(g.cam) < 0.05)) this.focusGoal = null;
    }
    this.controls.update();
    this.ownRings.material.opacity = 0.75 + 0.25 * Math.sin(t * 2.2);
    this.selRing.rotation.y = t * 0.6;
    if (this.detail.visible) this.detail.rotation.y = t * 0.08;
    this.dust.rotation.y = t * 0.002;
    // planet glows shrink as you zoom in, so the spheres show
    const camDist = this.camera.position.distanceTo(this.controls.target);
    this.planetGlow.material.size = Math.max(1.6, Math.min(6, camDist / 40));
    this.planetGlow.material.opacity = Math.min(0.75, 0.15 + camDist / 400);
    const rk = Math.max(1, camDist / 75);
    if (!this.ringK || Math.abs(rk / this.ringK - 1) > 0.06) this.updateRings(rk);
    this.updateFleets(now);
    if (!this._lt || t - this._lt > 0.05) { this._lt = t; this.updateLabels(now); }
    if (this.composer) this.composer.render(); else this.renderer.render(this.scene, this.camera);
  }
}

export function fmtDur(ms) {
  if (!(ms > 0)) return 'now';
  const s = Math.round(ms / 1000);
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m ${sec.toString().padStart(2, '0')}s`;
  return `${sec}s`;
}
