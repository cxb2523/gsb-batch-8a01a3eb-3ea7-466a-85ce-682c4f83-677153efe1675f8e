import { useEffect, useMemo, useRef } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import Buildings from "./Buildings";
import { Roads, Trees } from "./Streets";
import { Roundabout, Traffic } from "./Downtown";
import { Ground, Moon, PALETTE, Sky } from "./Backdrop";
import type { CityBuilding, CityLayout } from "../lib/types";
import { useReducedMotion } from "../lib/usePresence";
import { CameraChain, focusShot, type CameraPose } from "../lib/cameraChain";
import { setPointerCursor } from "../lib/cursor";
import { disposeAll } from "../lib/disposal";
import type { CameraCommandSpec } from "../lib/selection";

/** the single command shape App emits; kept here so the scene owns its props */
export type CameraCommand = CameraCommandSpec;

interface Home {
  pos: THREE.Vector3;
  target: THREE.Vector3;
  distance: number;
  /** how far the last tower sits from downtown, in world units */
  reach: number;
  /** how far the orbit pivot may be panned away from downtown */
  bound: number;
}

// the camera and the fog now derive from the actual city footprint, so the
// density knobs never leave the city cropped or lost in haze
function homeFor(layout: CityLayout): Home {
  const reach = Math.max(
    Math.abs(layout.extent.minX),
    layout.extent.maxX,
    Math.abs(layout.extent.minZ),
    layout.extent.maxZ,
  );
  // 1.02 sizes the disc the controller may pull back to; the opening shot sits
  // inside it. The camera also sits low (0.44 of that distance instead of 0.60),
  // so the towers are seen nearly side-on with the skyline against the sky
  // rather than from above like a plan. Polar angle stays ~24° above the
  // horizon, still inside the controller's tilt limit.
  const d = Math.max(280, reach * 1.02);
  const start = d * OPEN_DISTANCE;
  return {
    pos: new THREE.Vector3(start * 0.58, start * 0.44, start * 0.82),
    target: new THREE.Vector3(0, 16, 0),
    distance: d,
    reach,
    // a little past the last tower: you can pan to the edge, not into the void
    bound: Math.max(340, reach * 1.12),
  };
}

// Camera. Same model as git-city: a map-style OrbitControls whose pivot is
// wherever you last panned to, plus a fixed-rate eased tween (not a spring)
// for flying to a tower. Panning, orbiting and zooming all write that pivot,
// so the view is never locked to the middle of the city.
//
// Every camera move now goes through one CameraChain (src/lib/cameraChain.ts):
// a new token replaces whatever was in flight, and a user gesture also cancels
// it on the current frame. There is no longer a second tween that could fight
// the first.
const TWEEN_RATE = 0.7; // builds the same 1.4s flight as the reference
const ZOOM_MAX_FACTOR = 1.7; // how far out you may pull from the default view
const MAX_TILT = Math.PI / 2.1;
const AUTO_ROTATE_SPEED = 0.15;
// Where the opening shot sits, as a share of the disc the controls may pull back
// to. It used to open at 1.02 — just outside the last tower — which framed the
// whole town as a field of specks. 0.8 starts inside the outer ring: the
// skyline fills the frame, and the wide view is one wheel-spin away.
const OPEN_DISTANCE = 0.8;

interface RigProps {
  command: CameraCommand | null;
  target: CityBuilding | null;
  home: Home;
  buildings: CityBuilding[];
  onTakeover: () => void;
}

function Rig({ command, target, home, buildings, onTakeover }: RigProps) {
  const controls = useRef<OrbitControlsImpl | null>(null);
  const { camera, gl, scene } = useThree();
  const reduce = useReducedMotion();
  const chain = useMemo(() => new CameraChain(TWEEN_RATE), []);
  // the city stops turning on its own the moment the visitor takes the camera
  const userMoved = useRef(false);
  // set when a flight finished by itself; the next frame may re-enable idle turn
  const settling = useRef(false);

  // Seed the pivot from `home` once. This is done here instead of through the
  // `target` prop: drei would then hand the controls the very Vector3 that
  // `home` owns, and the pan clamp below would rewrite `home` in place.
  useEffect(() => {
    const ctl = controls.current;
    if (!ctl) return;
    ctl.target.copy(home.target);
    ctl.update();
  }, [home]);

  // OrbitControls has no pan limit, so the pivot is clamped after each frame
  // and the camera is shifted by the same delta — the view angle never changes.
  const clampPivot = () => {
    const ctl = controls.current;
    if (!ctl) return;
    const t = ctl.target;
    const nx = THREE.MathUtils.clamp(t.x, -home.bound, home.bound);
    const ny = THREE.MathUtils.clamp(t.y, 0, 240);
    const nz = THREE.MathUtils.clamp(t.z, -home.bound, home.bound);
    if (nx === t.x && ny === t.y && nz === t.z) return;
    camera.position.x += nx - t.x;
    camera.position.y += ny - t.y;
    camera.position.z += nz - t.z;
    t.set(nx, ny, nz);
    ctl.update();
  };

  /** the camera and the orbit pivot as they are this frame */
  const readPose = (): CameraPose => {
    const ctl = controls.current;
    return {
      pos: { x: camera.position.x, y: camera.position.y, z: camera.position.z },
      look: ctl
        ? { x: ctl.target.x, y: ctl.target.y, z: ctl.target.z }
        : { x: 0, y: 0, z: 0 },
    };
  };

  /** write a pose back to the camera and the pivot, once */
  const applyPose = (pose: CameraPose) => {
    const ctl = controls.current;
    if (!ctl) return;
    camera.position.set(pose.pos.x, pose.pos.y, pose.pos.z);
    ctl.target.set(pose.look.x, pose.look.y, pose.look.z);
    ctl.update();
  };

  // Dev-only read-only handle for the browser checks (scripts + verify).
  // It is stripped from production builds and exposes no behaviour.
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const probe = {
      camera: () => ({ x: camera.position.x, y: camera.position.y, z: camera.position.z }),
      target: () => {
        const c = controls.current;
        return c ? { x: c.target.x, y: c.target.y, z: c.target.z } : null;
      },
      flying: () => chain.isFlying,
      // where a tower's centre currently projects on screen (for browser checks)
      screenOf: (key: string) => {
        const b = buildings.find((x) => x.blog.id === key) ?? buildings.find((x) => x.blog.name === key);
        if (!b) return null;
        const v = new THREE.Vector3(b.x, b.h * 0.5, b.z);
        v.project(camera);
        const rect = gl.domElement.getBoundingClientRect();
        return {
          x: (v.x * 0.5 + 0.5) * rect.width,
          y: (-v.y * 0.5 + 0.5) * rect.height,
          visible: v.z < 1 && Math.abs(v.x) <= 1 && Math.abs(v.y) <= 1,
        };
      },
      counts: () => {
        let beams = 0;
        let wire = 0;
        let rings = 0;
        scene.traverse((o) => {
          if (!(o as THREE.Mesh).isMesh) return;
          const mesh = o as THREE.Mesh;
          const g = mesh.geometry?.type;
          const m = mesh.material as THREE.Material & { wireframe?: boolean };
          if (m?.type === "ShaderMaterial" && g === "CylinderGeometry") beams++;
          if (m?.wireframe) wire++;
          if (g === "RingGeometry") rings++;
        });
        return { beams, wire, rings };
      },
    };
    (window as unknown as { __cameraProbe?: typeof probe }).__cameraProbe = probe;
    return () => {
      delete (window as unknown as { __cameraProbe?: typeof probe }).__cameraProbe;
    };
  }, [camera, chain, scene, buildings, gl]);

  // ← every selection change arrives here as one command
  useEffect(() => {
    const ctl = controls.current;
    if (!command || !ctl) return;

    if (command.kind === "cancel") {
      // Esc / a blank click: freeze the flight where it currently is. This is
      // not a "fly home" — the camera must not jump, and nothing is applied
      // on top of the frame the visitor is looking at.
      if (chain.cancelWith(command.token)) applyPose(chain.pose());
      return;
    }

    // command.kind === "focus"
    if (!target) return; // the tower went away; nothing to fly to
    const shot = focusShot(target, { mobile: window.innerWidth < 640 });

    // a stale or repeated command is refused; a fresh one replaces the flight
    if (!chain.start(command.token, shot, readPose(), reduce)) return;
    // apply immediately: an eased flight starts at the same frame, and a
    // reduced-motion command must land this very frame
    applyPose(chain.pose());
    ctl.autoRotate = false;
  }, [command, target, reduce, chain]);

  // Esc freezes an in-flight move in this same tick, before the parent's Esc
  // handler issues the follow-up "cancel" command. That ordering matters: the
  // flight stops at the current frame instead of snapping back to its origin,
  // and the command that follows finds nothing left to cancel.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !chain.isFlying) return;
      applyPose(chain.cancel());
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [chain]);

  // Taking the camera: a drag that actually moves, or any wheel zoom, ends the
  // flight on the spot. A plain click (selecting a tower, or the empty sky) is
  // not a takeover — a few pixels of pointer jitter must not count either — so
  // clicks fall through to the selection handlers instead of cancelling.
  useEffect(() => {
    const el = gl.domElement;
    let down: { x: number; y: number } | null = null;

    const takeover = () => {
      if (!chain.isFlying) return;
      applyPose(chain.cancel()); // freeze where the flight is; nothing later re-applies it
      userMoved.current = true;
      onTakeover();
    };

    const onDown = (e: PointerEvent) => {
      down = { x: e.clientX, y: e.clientY };
    };
    const onMove = (e: PointerEvent) => {
      if (!down) return;
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) <= 3) return;
      takeover();
    };
    const onUp = () => {
      down = null;
    };
    const onWheel = () => takeover();

    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onUp);
    el.addEventListener("wheel", onWheel, { passive: true });
    return () => {
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointercancel", onUp);
      el.removeEventListener("wheel", onWheel);
    };
  }, [gl, chain, onTakeover]);

  useFrame((_, delta) => {
    const ctl = controls.current;
    if (!ctl) return;
    if (chain.isFlying) {
      applyPose(chain.step(delta));
      if (!chain.isFlying) settling.current = true;
      return;
    }
    // Once a flight settles by itself, the city may idle-turn again — but
    // never around a selected tower, and never after the visitor took over.
    if (settling.current) {
      settling.current = false;
      const ctl2 = controls.current;
      if (ctl2 && !userMoved.current && !target) ctl2.autoRotate = true;
    }
    // OrbitControls keeps itself up to date (damping + auto-rotate); all that
    // is left is keeping the pivot inside the city
    clampPivot();
  });

  return (
    <OrbitControls
      ref={controls}
      makeDefault
      enableDamping
      dampingFactor={0.08}
      minDistance={32}
      maxDistance={home.distance * ZOOM_MAX_FACTOR}
      maxPolarAngle={MAX_TILT}
      autoRotate
      autoRotateSpeed={AUTO_ROTATE_SPEED}
      // Map bindings, the ones every map app trained the hand to expect:
      // left drag slides the city, right drag orbits and tilts, wheel zooms
      // toward the pointer. Panning stays in the ground plane, so a drag never
      // lifts the camera off the map the way free panning would.
      mouseButtons={{
        LEFT: THREE.MOUSE.PAN,
        MIDDLE: THREE.MOUSE.DOLLY,
        RIGHT: THREE.MOUSE.ROTATE,
      }}
      touches={{ ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE }}
      screenSpacePanning={false}
      zoomToCursor
    />
  );
}

const beamFragment = /* glsl */ `
  varying float vY;
  uniform vec3 uColor;
  uniform float uOpacity;
  void main() {
    float a = pow(1.0 - vY, 1.6) * uOpacity;
    gl_FragColor = vec4(uColor, a);
  }
`;

function Beam({ x, z, y, color }: { x: number; z: number; y: number; color: string }) {
  // owned explicitly (not by JSX children) so the unmount cleanup below can
  // dispose exactly these two resources
  const geometry = useMemo(() => new THREE.CylinderGeometry(1.6, 2.6, 300, 8, 1, true), []);
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: /* glsl */ `
          varying float vY;
          void main() {
            vY = uv.y;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: beamFragment,
        uniforms: { uColor: { value: new THREE.Color(color) }, uOpacity: { value: 0.5 } },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        fog: false,
      }),
    [color],
  );

  useEffect(() => {
    return () => {
      disposeAll([geometry, material]);
    };
  }, [geometry, material]);

  return <mesh position={[x, y + 150, z]} geometry={geometry} material={material} renderOrder={5} />;
}

function SelectionMarker({ building }: { building: CityBuilding | null }) {
  const ring = useRef<THREE.Mesh>(null);
  const w = building?.w ?? 0;

  const ringGeometry = useMemo(
    () => (w > 0 ? new THREE.RingGeometry(w * 0.95, w * 1.18, 6) : null),
    [w],
  );
  const ringMaterial = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: "#ffe3a8",
        transparent: true,
        opacity: 0.75,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    [],
  );

  // selection cleared or scene unmounted → geometry and material are released
  useEffect(() => {
    return () => {
      disposeAll([ringGeometry, ringMaterial]);
    };
  }, [ringGeometry, ringMaterial]);

  useFrame((state) => {
    if (!ring.current) return;
    const s = 1 + Math.sin(state.clock.elapsedTime * 2.4) * 0.06;
    ring.current.scale.setScalar(s);
  });

  if (!building || !ringGeometry) return null;

  return (
    <group>
      <mesh
        ref={ring}
        position={[building.x, 0.9, building.z]}
        rotation={[-Math.PI / 2, 0, 0]}
        geometry={ringGeometry}
        material={ringMaterial}
        renderOrder={6}
      />
      <Beam x={building.x} z={building.z} y={building.h} color="#ffe3a8" />
    </group>
  );
}

function HoverMarker({ building }: { building: CityBuilding | null }) {
  const w = building?.w ?? 0;
  const d = building?.d ?? 0;
  const h = building?.h ?? 0;

  const geometry = useMemo(
    () => (building ? new THREE.BoxGeometry(w + 1.6, h + 1, d + 1.6) : null),
    [building, w, h, d],
  );
  const material = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: "#fff6d8",
        transparent: true,
        opacity: 0.22,
        wireframe: true,
        depthWrite: false,
      }),
    [],
  );

  // hovering away or unmounting releases the wireframe's buffers
  useEffect(() => {
    return () => {
      disposeAll([geometry, material]);
    };
  }, [geometry, material]);

  if (!building || !geometry) return null;
  return (
    <mesh position={[building.x, (building.h + 1) / 2, building.z]} geometry={geometry} material={material} />
  );
}

interface CitySceneProps {
  layout: CityLayout;
  selected: CityBuilding | null;
  hovered: CityBuilding | null;
  command: CameraCommand | null;
  onHover: (b: CityBuilding | null) => void;
  onSelect: (b: CityBuilding | null) => void;
  /** the visitor grabbed the camera while a flight was running */
  onTakeover: () => void;
}

// Sky, stars and moon ride with the camera.
//
// They used to sit at the world origin, which worked while the camera stayed
// inside the dome — but this city's radius is ~1400 and the default camera sits
// ~2300 out, so the star shell (r = 2400) was barely behind the viewer and read
// as a dome hanging over the town. Panning could also take the camera outside
// it entirely. Anchoring the dome to the camera removes the parallax: the stars
// stay put relative to the viewer, which is exactly how an infinitely distant
// sky behaves.
function SkyDome() {
  const { camera } = useThree();
  const group = useRef<THREE.Group>(null);
  useFrame(() => {
    group.current?.position.copy(camera.position);
  });
  return (
    <group ref={group}>
      <Sky />
      <Moon />
    </group>
  );
}

export default function CityScene({
  layout,
  selected,
  hovered,
  command,
  onHover,
  onSelect,
  onTakeover,
}: CitySceneProps) {
  const home = useMemo(() => homeFor(layout), [layout]);
  const byId = useMemo(() => new Map(layout.buildings.map((b) => [b.blog.id, b])), [layout]);
  const commandTarget =
    command?.kind === "focus" && command.id ? (byId.get(command.id) ?? null) : null;
  // haze is measured against the city, not the camera: moving closer must not
  // swallow the far side of town
  const fog = useMemo(
    () => ({ color: PALETTE.fog, near: home.reach * 1.35, far: home.reach * 2.9 }),
    [home],
  );
  // a press that turned into an orbit drag must not count as "clicked the sky"
  const missPress = useRef<{ x: number; y: number } | null>(null);

  return (
    <Canvas
      dpr={[1, 1.8]}
      camera={{ position: [home.pos.x, home.pos.y, home.pos.z], fov: 42, near: 2, far: 12000 }}
      gl={{ antialias: true, powerPreference: "high-performance" }}
      onCreated={({ gl }) => {
        gl.setClearColor(PALETTE.skyBottom);
      }}
      onPointerDown={(e) => {
        missPress.current = { x: e.clientX, y: e.clientY };
      }}
      onPointerMissed={(e) => {
        const p = missPress.current;
        missPress.current = null;
        if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 8) return;
        onHover(null);
        onSelect(null);
      }}
    >
      <fog attach="fog" args={[fog.color, fog.near, fog.far]} />
      <SkyDome />
      <ambientLight intensity={0.5} />
      {/* the only light in the scene: it shades the trees and the monument,
          everything else is unlit shaders */}
      <hemisphereLight args={["#3d5c8c", "#0a0f18", 2.1]} />
      <Ground layout={layout} />
      <Roads layout={layout} />
      <Roundabout layout={layout} />
      <Traffic layout={layout} />
      <Trees layout={layout} />
      <Buildings layout={layout} onHover={onHover} onSelect={onSelect} fog={fog} />
      <SelectionMarker building={selected} />
      <HoverMarker building={hovered} />
      <CursorSync hovering={Boolean(hovered)} />
      <Rig command={command} target={commandTarget} home={home} buildings={layout.buildings} onTakeover={onTakeover} />
    </Canvas>
  );
}

// The pointer cursor is a pure function of the hover state: when hover clears
// (pointer out, pointer down on the sky, Esc, unmount) the class goes away.
// It must live inside <Canvas> to reach the renderer's DOM element.
function CursorSync({ hovering }: { hovering: boolean }) {
  const { gl } = useThree();
  useEffect(() => {
    const el = gl.domElement;
    setPointerCursor(el, hovering);
    return () => setPointerCursor(el, false);
  }, [gl, hovering]);
  return null;
}
