/**
 * The zero: a thick ring of seven blocks, one for each department, with the Coordinator as the light in the middle.
 * A block rises when its department works. It draws only when something moves, and never while the tab is hidden.
 */
import {
  BufferGeometry,
  CylinderGeometry,
  DirectionalLight,
  ExtrudeGeometry,
  MathUtils,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  NeutralToneMapping,
  PCFShadowMap,
  PerspectiveCamera,
  Plane,
  PlaneGeometry,
  PMREMGenerator,
  PointLight,
  Raycaster,
  Scene,
  ShadowMaterial,
  Shape,
  SphereGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Material,
} from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { Look } from "./say";

const TALLEST = 1.75;
const BASE = 0.2;
const HEIGHT: Record<Look, number> = { working: 1.55, you: 1.15, queued: 0.75, done: 0.55, rest: 0.3, empty: 0.14 };
const COLOUR: Record<Look, string> = { working: "#efe8da", you: "#efe8da", queued: "#ded5c6", done: "#cfc7b8", rest: "#8b8177", empty: "#5d554e" };
const INLAY: Partial<Record<Look, string>> = { working: "#f2cf4a", you: "#ee7f66" };

const RX = 6.1;
const RY = 3.75;
const WIDTH = 1.35;
/** How far around the first block starts, and the space between two blocks. */
const START = 0.535;
const GAP = 0.0085;

/** A point on the zero at an angle, moved outwards by some amount. Rounder than an ellipse at the corners, like the digit. */
function onRing(angle: number, out: number): [number, number] {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const n = 2 / 2.35;
  return [Math.sign(c) * Math.abs(c) ** n * (RX + out), Math.sign(s) * Math.abs(s) ** n * (RY + out)];
}

/** Angles by distance along the ring, so all seven blocks are equally long. */
const angleAt = (() => {
  const steps = 1_440;
  const length = [0];
  for (let i = 1; i <= steps; i++) {
    const a = onRing(((i - 1) / steps) * 2 * Math.PI, 0);
    const b = onRing((i / steps) * 2 * Math.PI, 0);
    length.push(length[i - 1]! + Math.hypot(a[0] - b[0], a[1] - b[1]));
  }
  return (part: number) => {
    const goal = (((part % 1) + 1) % 1) * length[steps]!;
    return (length.findIndex((l) => l >= goal) / steps) * 2 * Math.PI;
  };
})();

function block(from: number, to: number, height: number, inner: number, outer: number, bevel: number): BufferGeometry {
  const shape = new Shape();
  const n = 48;
  for (let i = 0; i <= n; i++) {
    const [x, z] = onRing(angleAt(from + ((to - from) * i) / n), outer);
    if (i) shape.lineTo(x, -z);
    else shape.moveTo(x, -z);
  }
  for (let i = n; i >= 0; i--) {
    const [x, z] = onRing(angleAt(from + ((to - from) * i) / n), inner);
    shape.lineTo(x, -z);
  }
  return new ExtrudeGeometry(shape, { depth: height, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 5 }).rotateX(-Math.PI / 2);
}

const clay = (color: string) => new MeshPhysicalMaterial({ color, roughness: 0.62, clearcoat: 0.25, clearcoatRoughness: 0.55 });
const ease = (t: number) => 1 - (1 - t) ** 3;

export interface Place {
  x: number;
  y: number;
  /** On the far side, where the label goes above. */
  far: boolean;
}

export interface Ring {
  show(looks: Look[]): void;
  /** Sends a bead from one department to another. null is the Coordinator. */
  handOff(from: number | null, to: number | null): void;
  /** Lifts one block a little: the pointer or the keyboard is on it. */
  point(index: number | null): void;
  places(): { blocks: Place[]; middle: { x: number; y: number } };
  resize(): void;
  close(): void;
}

/** Returns null where there is no 3D: the list beside it says the same. */
export function drawRing(host: HTMLElement, options: { still: boolean; onPick(index: number): void; onPoint(index: number | null): void; onMove(): void }): Ring | null {
  let renderer: WebGLRenderer;
  try {
    renderer = new WebGLRenderer({ antialias: true, alpha: true });
  } catch {
    return null;
  }
  const { still } = options;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.toneMapping = NeutralToneMapping;
  renderer.toneMappingExposure = 0.95;
  renderer.localClippingEnabled = true;
  renderer.domElement.setAttribute("aria-hidden", "true");
  host.append(renderer.domElement);

  const scene = new Scene();
  const pmrem = new PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.32;
  pmrem.dispose();

  const camera = new PerspectiveCamera(30, 1, 0.1, 100);
  const sun = new DirectionalLight("#fff1d8", 2.7);
  sun.position.set(-8, 13, 5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -11, right: 11, top: 11, bottom: -11 });
  sun.shadow.radius = 6;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  scene.add(sun);

  const add = (geometry: BufferGeometry, material: Material, y = 0, casts = true) => {
    const mesh = new Mesh(geometry, material);
    mesh.position.y = y;
    mesh.castShadow = casts;
    mesh.receiveShadow = true;
    scene.add(mesh);
    return mesh;
  };
  add(new PlaneGeometry(80, 80).rotateX(-Math.PI / 2), new ShadowMaterial({ opacity: 0.42 }), 0, false);
  add(block(0.0001, 0.9999, 0.1, -WIDTH / 2 - 0.16, WIDTH / 2 + 0.16, 0.05), clay("#4a433e"));

  // Blocks are all equally tall and stand sunk into the base. Rising is moving up.
  const floor = new Plane(new Vector3(0, 1, 0), -BASE + 0.04);
  const blocks = Array.from({ length: 7 }, (_, i) => {
    const from = START + i / 7 + GAP;
    const to = START + (i + 1) / 7 - GAP;
    const material = clay(COLOUR.empty);
    material.clippingPlanes = [floor];
    material.clipShadows = true;
    const body = add(block(from, to, TALLEST, -WIDTH / 2 + 0.07, WIDTH / 2 - 0.07, 0.07), material);
    const light = new MeshStandardMaterial({ color: "#f2cf4a", emissive: "#f2cf4a", emissiveIntensity: 0.35, roughness: 0.6 });
    const inlay = add(block(from + 0.012, to - 0.012, 0.02, -0.13, 0.13, 0.02), light, 0, false);
    inlay.visible = false;
    // The two blocks at the narrow ends have their label a little off the middle, clear of their neighbours.
    const middle = from + (to - from) * (i === 3 ? 0.64 : i === 6 ? 0.24 : 0.5);
    return { body, inlay, material, light, middle, far: i < 3, look: "empty" as Look, height: HEIGHT.empty, from: HEIGHT.empty, to: HEIGHT.empty, since: -Infinity };
  });

  add(new CylinderGeometry(1.32, 1.42, 0.3, 80), clay("#5a524b"), 0.15);
  const lens = add(new SphereGeometry(0.98, 64, 40), new MeshPhysicalMaterial({ color: "#f6dc77", emissive: "#f0c637", emissiveIntensity: 0.4, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.2 }), 0.62);
  lens.scale.y = 0.62;
  const lamp = new PointLight("#f6cf5a", 26, 9, 1.9);
  lamp.position.set(0, 1.7, 0);
  scene.add(lamp);

  const beadShape = new SphereGeometry(0.2, 32, 32);
  const beadSkin = new MeshStandardMaterial({ color: "#f2cf4a", emissive: "#f2cf4a", emissiveIntensity: 0.5, roughness: 0.35 });
  const beads: { mesh: Mesh; path: (t: number) => Vector3; since: number }[] = [];

  let lifted: number | null = null;
  const lean = new Vector2();
  const leanTo = new Vector2();
  let frame = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function placeCamera() {
    const width = host.clientWidth;
    const height = host.clientHeight;
    if (!width || !height) return;
    // Far enough away that the whole ring fits, and its labels where they stand around it (manager.css).
    const labels = window.matchMedia("(min-width: 68.01rem)").matches;
    const away = labels ? Math.max(1.06, 1.6 / (width / height)) : Math.max(0.8, 1.3 / (width / height));
    renderer.setSize(width, height);
    camera.aspect = width / height;
    camera.position.set(lean.x * 1.6, 13.2 * away - lean.y * 0.9, 17.5 * away);
    camera.lookAt(0, 0.1, 0.45);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
  }

  function aim() {
    const away = camera.position.z / 17.5;
    camera.position.set(lean.x * 1.6, 13.2 * away - lean.y * 0.9, 17.5 * away);
    camera.lookAt(0, 0.1, 0.45);
    camera.updateMatrixWorld(true);
  }

  function draw(now: number) {
    frame = 0;
    let moving = false;
    let breathing = false;
    for (const [i, b] of blocks.entries()) {
      const t = MathUtils.clamp((now - b.since) / 700, 0, 1);
      b.height = MathUtils.lerp(b.from, b.to, ease(t));
      if (t < 1) moving = true;
      b.body.position.y = BASE + b.height - TALLEST + (i === lifted ? 0.12 : 0);
      b.inlay.position.y = BASE + b.height + 0.08 + (i === lifted ? 0.12 : 0);
      if (b.look === "working" && !still) {
        b.light.emissiveIntensity = 0.38 + 0.22 * Math.sin(now / 700);
        breathing = true;
      }
    }
    for (const bead of [...beads]) {
      const t = (now - bead.since) / 1_800;
      if (t >= 1) {
        scene.remove(bead.mesh);
        beads.splice(beads.indexOf(bead), 1);
        continue;
      }
      bead.mesh.position.copy(bead.path(ease(Math.max(0, t))));
      moving = true;
    }
    if (lean.distanceTo(leanTo) > 0.002) {
      lean.lerp(leanTo, 0.08);
      aim();
      options.onMove();
      moving = true;
    }
    renderer.render(scene, camera);
    if (moving) wake();
    // A slow glow doesn't need sixty pictures a second.
    else if (breathing) timer = setTimeout(wake, 60);
  }
  const wake = () => {
    clearTimeout(timer);
    if (!frame && !document.hidden) frame = requestAnimationFrame(draw);
  };

  const spot = (index: number | null): { part: number | null; at: Vector3 } => {
    const b = index === null ? undefined : blocks[index];
    if (!b) return { part: null, at: new Vector3(0, 1.5, 0) };
    const part = START + (index! + 0.5) / 7;
    const [x, z] = onRing(angleAt(part), 0);
    return { part, at: new Vector3(x, BASE + b.to + 0.4, z) };
  };

  const project = (point: Vector3) => {
    const p = point.project(camera);
    return { x: ((p.x + 1) / 2) * host.clientWidth, y: ((1 - p.y) / 2) * host.clientHeight };
  };

  const ray = new Raycaster();
  function under(event: PointerEvent | MouseEvent): number | null {
    const box = renderer.domElement.getBoundingClientRect();
    ray.setFromCamera(new Vector2(((event.clientX - box.left) / box.width) * 2 - 1, 1 - ((event.clientY - box.top) / box.height) * 2), camera);
    const [hit] = ray.intersectObjects(blocks.map((b) => b.body)).filter((h) => h.point.y > BASE);
    return hit ? blocks.findIndex((b) => b.body === hit.object) : null;
  }
  const onPointer = (event: PointerEvent) => {
    const box = host.getBoundingClientRect();
    if (!still && event.pointerType === "mouse") leanTo.set((event.clientX - box.left) / box.width - 0.5, (event.clientY - box.top) / box.height - 0.5);
    options.onPoint(under(event));
    wake();
  };
  const onLeave = () => {
    leanTo.set(0, 0);
    options.onPoint(null);
    wake();
  };
  const onClick = (event: MouseEvent) => {
    const index = under(event);
    if (index !== null) options.onPick(index);
  };
  const canvas = renderer.domElement;
  canvas.addEventListener("pointermove", onPointer);
  canvas.addEventListener("pointerleave", onLeave);
  canvas.addEventListener("click", onClick);
  document.addEventListener("visibilitychange", wake);

  placeCamera();
  wake();

  return {
    show(looks) {
      const now = performance.now();
      for (const [i, b] of blocks.entries()) {
        const look = looks[i] ?? "empty";
        if (look === b.look && b.since !== -Infinity) continue;
        b.look = look;
        b.from = b.height;
        b.to = HEIGHT[look];
        b.since = still ? now - 1_000 : now;
        b.material.color.set(COLOUR[look]);
        const inlay = INLAY[look];
        b.inlay.visible = inlay !== undefined;
        if (inlay) {
          b.light.color.set(inlay);
          b.light.emissive.set(inlay);
          b.light.emissiveIntensity = 0.35;
        }
      }
      wake();
    },
    handOff(from, to) {
      if (still || from === to || beads.length > 4) return;
      const a = spot(from);
      const b = spot(to);
      const mesh = new Mesh(beadShape, beadSkin);
      mesh.castShadow = true;
      mesh.position.copy(a.at);
      scene.add(mesh);
      const along = a.part !== null && b.part !== null ? { from: a.part, by: (((b.part - a.part) % 1) + 1) % 1 } : null;
      beads.push({
        mesh,
        since: performance.now(),
        path: (t) => {
          const y = MathUtils.lerp(a.at.y, b.at.y, t) + Math.sin(t * Math.PI) * 0.9;
          if (!along) return new Vector3(MathUtils.lerp(a.at.x, b.at.x, t), y, MathUtils.lerp(a.at.z, b.at.z, t));
          const [x, z] = onRing(angleAt(along.from + along.by * t), 0);
          return new Vector3(x, y, z);
        },
      });
      wake();
    },
    point(index) {
      if (index === lifted) return;
      lifted = index;
      canvas.style.cursor = index === null ? "" : "pointer";
      wake();
    },
    places: () => ({
      blocks: blocks.map((b) => {
        const [x, z] = onRing(angleAt(b.middle), WIDTH / 2 + 0.1);
        return { ...project(new Vector3(x, b.far ? b.to + 0.3 : 0, z)), far: b.far };
      }),
      middle: project(new Vector3(-1.75, 0.3, 0)),
    }),
    resize() {
      placeCamera();
      wake();
    },
    close() {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", wake);
      scene.traverse((o) => {
        if (!(o instanceof Mesh)) return;
        (o.geometry as BufferGeometry).dispose();
        (o.material as Material).dispose();
      });
      scene.environment?.dispose();
      renderer.dispose();
      canvas.remove();
    },
  };
}
