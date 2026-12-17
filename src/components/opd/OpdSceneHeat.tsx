"use client";

import { useContext, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import { Color, DynamicDrawUsage, Object3D } from "three";
import type { InstancedMesh, Mesh, MeshStandardMaterial } from "three";
import type { BottleneckMeasureKey, BottleneckStageKey } from "@/lib/opd/bottleneck-types";
import type { OpdFlowKey } from "@/lib/opd/types";
import { fmtNum } from "../format";
import { LabelPortal, now } from "../scene3d";
import { LEVEL_TEXT, TONE_HEX, type SceneFlowEdge, type SceneHeat, type SceneStageHeat } from "./bottleneck/heat";

/*
 * Bottleneck layer of the OPD hall (OpdScene): one heat pillar per point of
 * the path (height = people there now, colour = wait / target, a pulsing
 * ring on the bottleneck) and flow ribbons between the points (width = people
 * who moved in the last hour). Pillars of the waiting areas stand on the
 * area's back wall; the doctor queue and the exam rooms have theirs in the
 * corridor. Clicking a pillar (or its label button) opens the point's
 * details. Only a few meshes: cheap also on "low" quality.
 */

/** Where the hall has its areas (from OpdScene's layout). */
export interface HeatSite {
  zones: { key: OpdFlowKey; x: number; z: number; w: number; depth: number }[];
  corridorZ: number;
  W: number;
  exitX: number | null;
}

const STAGE_ZONE: Partial<Record<BottleneckStageKey, OpdFlowKey>> = {
  screen: "screening",
  post: "after_doctor",
  lab: "lab",
  drug: "pharmacy",
};
const WALL_TOP = 1.66;
const PILLAR_R = 0.6;
const MAX_H = 7;
const RIBBON_Y = 0.13;
/**
 * Pillar labels float at least this high above the pillar's base, on a thin
 * stem: above the area / sign labels of the hall (zone pills, exit, "other",
 * Admit at about 2-3 units), so a short pillar's label never covers them.
 * Corridor pillars (doctor / exam) stand on the floor further back, so their
 * labels go higher, into the line of the doctor-queue label, not the signs.
 */
const LABEL_MIN_Y = { wall: 5.4, floor: 8.8 };

type P = [number, number];

/** Floor anchor of each node of the path, and the base of each pillar. */
function sitesOf(site: HeatSite) {
  const zone = (k: OpdFlowKey) => site.zones.find((z) => z.key === k);
  const side = Math.max(6, site.W * 0.15);
  const pillar = new Map<BottleneckStageKey, { x: number; y: number; z: number }>();
  const anchor = new Map<string, P>();
  for (const [stage, key] of Object.entries(STAGE_ZONE) as [BottleneckStageKey, OpdFlowKey][]) {
    const z = zone(key);
    if (!z) continue;
    // left part of the wall: the right ends hold the exit door / signs of the corridor
    pillar.set(stage, { x: z.x - z.w * 0.25, y: WALL_TOP, z: z.z + 0.08 });
    anchor.set(stage, [z.x, z.z - 0.5]);
  }
  pillar.set("doctor", { x: -side, y: 0, z: site.corridorZ + 0.4 });
  pillar.set("exam", { x: side, y: 0, z: site.corridorZ + 0.4 });
  anchor.set("doctor", [-side, site.corridorZ]);
  anchor.set("exam", [side, site.corridorZ]);
  const scr = zone("screening");
  if (scr) anchor.set("entry", [scr.x - scr.w / 2 + 0.6, scr.z + scr.depth + 2.6]);
  if (site.exitX !== null) anchor.set("exit", [site.exitX - 1.4, site.corridorZ]);
  return { pillar, anchor };
}

/** L-shaped route along a corridor lane (entry: straight up the front strip to the screening area). */
function routeOf(e: SceneFlowEdge, a: P, b: P, lane: number, site: HeatSite): P[] {
  if (e.from === "entry") return [a, [a[0], a[1] - 2.2], [b[0], a[1] - 2.2]];
  const zl = site.corridorZ + lane;
  return [a, [a[0], zl], [b[0], zl], b];
}

function HeatLabel({ position, front = false, children }: { position: [number, number, number]; front?: boolean; children: ReactNode }) {
  const portal = useContext(LabelPortal) ?? undefined;
  return (
    <Html portal={portal} position={position} center zIndexRange={front ? [40, 17] : [16, 0]}>
      {children}
    </Html>
  );
}

function Pillar({
  s,
  at,
  maxWip,
  isFinding,
  selected,
  anim,
  compact,
  onSelect,
}: {
  s: SceneStageHeat;
  /** The area has its own name label: show only the numbers. */
  compact: boolean;
  at: { x: number; y: number; z: number };
  maxWip: number;
  isFinding: boolean;
  selected: boolean;
  anim: boolean;
  onSelect?: (k: BottleneckMeasureKey) => void;
}) {
  const h = 0.35 + (MAX_H - 0.35) * Math.min(1, s.wip / maxWip);
  const labelY = Math.max(h + 0.75, at.y > 0 ? LABEL_MIN_Y.wall : LABEL_MIN_Y.floor);
  const color = TONE_HEX[s.tone];
  const mat = useRef<MeshStandardMaterial>(null);
  const ring = useRef<Mesh>(null);
  const pulse = isFinding && s.level === "critical";
  useFrame(() => {
    if (!pulse || !anim) return;
    const k = (Math.sin(now() * 4) + 1) / 2;
    if (mat.current) mat.current.emissiveIntensity = 0.25 + 0.75 * k;
    if (ring.current) ring.current.scale.setScalar(1 + 0.6 * k);
  });
  const click = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onSelect?.(s.key);
  };
  const setCursor = (c: string) => () => {
    document.body.style.cursor = c;
  };
  return (
    <group position={[at.x, at.y, at.z]}>
      <mesh
        position={[0, h / 2, 0]}
        castShadow
        onClick={click}
        onPointerOver={onSelect ? setCursor("pointer") : undefined}
        onPointerOut={onSelect ? setCursor("") : undefined}
      >
        <cylinderGeometry args={[PILLAR_R, PILLAR_R, h, 20]} />
        <meshStandardMaterial ref={mat} color={color} emissive={color} emissiveIntensity={pulse ? 0.6 : 0.2} transparent opacity={0.88} roughness={0.4} />
      </mesh>
      <mesh position={[0, h + 0.02, 0]}>
        <cylinderGeometry args={[PILLAR_R * 1.05, PILLAR_R * 1.05, 0.04, 20]} />
        <meshStandardMaterial color={new Color(color).offsetHSL(0, 0, -0.15)} />
      </mesh>
      {pulse || selected ? (
        <mesh ref={ring} position={[0, 0.06, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[PILLAR_R * 1.4, PILLAR_R * 1.9, 32]} />
          <meshBasicMaterial color={selected ? "#1f9a8f" : "#ef4444"} transparent opacity={0.85} />
        </mesh>
      ) : null}
      {labelY > h + 0.3 ? (
        <mesh position={[0, (h + labelY) / 2, 0]}>
          <cylinderGeometry args={[0.04, 0.04, labelY - h, 6]} />
          <meshBasicMaterial color={color} />
        </mesh>
      ) : null}
      <HeatLabel position={[0, labelY, 0]} front={pulse}>
        <button
          type="button"
          onClick={() => onSelect?.(s.key)}
          className={`whitespace-nowrap rounded-md border-2 bg-white/95 px-1.5 py-0.5 text-center text-xs shadow ${selected ? "ring-2 ring-brand-500" : ""}`}
          style={{ borderColor: color }}
          aria-label={`${s.label}: ${s.wip} คน ${LEVEL_TEXT[s.level]} ดูรายละเอียด`}
        >
          {compact ? null : <span className="font-semibold">{s.label} </span>}
          <span className="tabular-nums">
            {fmtNum(s.wip)} คน
            {s.p90 !== null ? (
              <>
                <br />
                90% รอไม่เกิน {fmtNum(Math.round(s.p90))} นาที
              </>
            ) : null}
          </span>
          {pulse ? <span className="ml-1 rounded bg-red-600 px-1 font-semibold text-white">คอขวด</span> : null}
        </button>
      </HeatLabel>
    </group>
  );
}

const dummy = new Object3D();

/** Ribbons + arrow heads + (animated) dots moving along them. */
function Ribbons({ routes, anim }: { routes: { pts: P[]; width: number; n: number }[]; anim: boolean }) {
  const dots = useRef<InstancedMesh>(null);
  const invalidate = useThree((s) => s.invalidate);
  const lens = useMemo(
    () =>
      routes.map((r) => {
        const seg = r.pts.slice(1).map((p, i) => Math.hypot(p[0] - r.pts[i][0], p[1] - r.pts[i][1]));
        return { seg, total: seg.reduce((a, b) => a + b, 0) };
      }),
    [routes],
  );
  const dotList = useMemo(
    () => routes.flatMap((r, i) => Array.from({ length: r.n > 0 ? Math.min(6, Math.ceil(r.n / 5)) : 0 }, (_, k) => ({ i, k, of: Math.min(6, Math.ceil(r.n / 5)) }))),
    [routes],
  );
  const place = (t: number) => {
    const m = dots.current;
    if (!m) return;
    dotList.forEach((d, j) => {
      const r = routes[d.i];
      const L = lens[d.i];
      let s = (((t * 2.2) / Math.max(L.total, 1) + d.k / d.of) % 1) * L.total;
      let q = 0;
      while (q < L.seg.length - 1 && s > L.seg[q]) {
        s -= L.seg[q];
        q++;
      }
      const a = r.pts[q];
      const b = r.pts[q + 1];
      const f = L.seg[q] > 0 ? Math.min(1, s / L.seg[q]) : 0;
      dummy.position.set(a[0] + (b[0] - a[0]) * f, RIBBON_Y + 0.12, a[1] + (b[1] - a[1]) * f);
      dummy.updateMatrix();
      m.setMatrixAt(j, dummy.matrix);
    });
    m.instanceMatrix.needsUpdate = true;
  };
  useLayoutEffect(() => {
    place(0);
    invalidate();
  });
  useFrame(() => {
    if (anim) place(now());
  });
  return (
    <>
      {routes.map((r, i) => (
        <group key={i}>
          {r.pts.slice(1).map((b, k) => {
            const a = r.pts[k];
            const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
            if (len < 0.01) return null;
            const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
            return (
              <mesh key={k} position={[(a[0] + b[0]) / 2, RIBBON_Y, (a[1] + b[1]) / 2]} rotation={[0, -ang, 0]}>
                <boxGeometry args={[len + r.width, 0.04, r.width]} />
                <meshStandardMaterial color={r.n > 0 ? "#0f766e" : "#94a3b8"} transparent opacity={r.n > 0 ? 0.7 : 0.35} />
              </mesh>
            );
          })}
          {(() => {
            const b = r.pts[r.pts.length - 1];
            const a = r.pts[r.pts.length - 2];
            const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
            return (
              <mesh position={[b[0], RIBBON_Y + 0.05, b[1]]} rotation={[0, -ang, -Math.PI / 2]}>
                <coneGeometry args={[Math.max(0.3, r.width), 0.7, 3]} />
                <meshStandardMaterial color={r.n > 0 ? "#0f766e" : "#94a3b8"} />
              </mesh>
            );
          })()}
        </group>
      ))}
      {dotList.length > 0 ? (
        <instancedMesh
          key={`d${dotList.length}`}
          ref={(m) => {
            dots.current = m;
            if (m) m.instanceMatrix.setUsage(DynamicDrawUsage);
          }}
          args={[undefined, undefined, dotList.length]}
          frustumCulled={false}
        >
          <sphereGeometry args={[0.16, 10, 8]} />
          <meshStandardMaterial color="#ccfbf1" emissive="#2dd4bf" emissiveIntensity={0.6} />
        </instancedMesh>
      ) : null}
    </>
  );
}

const LANES = [-1.1, -0.55, 0, 0.55, 1.1, 0.3];

export function HeatLayer({
  heat,
  site,
  findingStage,
  selected,
  anim,
  onSelect,
}: {
  heat: SceneHeat;
  site: HeatSite;
  findingStage: BottleneckStageKey | null;
  selected: BottleneckMeasureKey | null;
  anim: boolean;
  onSelect?: (k: BottleneckMeasureKey) => void;
}) {
  const { pillar, anchor } = useMemo(() => sitesOf(site), [site]);
  const routes = useMemo(() => {
    const maxN = Math.max(1, ...heat.edges.map((e) => e.n));
    return heat.edges.flatMap((e, i) => {
      const a = anchor.get(e.from);
      const b = anchor.get(e.to);
      if (!a || !b) return [];
      return [{ pts: routeOf(e, a, b, LANES[i % LANES.length], site), width: 0.12 + 0.7 * (e.n / maxN), n: e.n }];
    });
  }, [heat.edges, anchor, site]);
  return (
    <>
      {heat.stages.map((s) => {
        const at = pillar.get(s.key);
        return at ? (
          <Pillar
            key={s.key}
            s={s}
            at={at}
            maxWip={heat.maxWip}
            isFinding={findingStage === s.key}
            selected={selected === s.key}
            anim={anim}
            compact={s.key in STAGE_ZONE}
            onSelect={onSelect}
          />
        ) : null;
      })}
      <Ribbons routes={routes} anim={anim} />
    </>
  );
}
