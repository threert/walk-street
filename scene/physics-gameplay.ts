// Milestone M8 — Rapier 3D Physics Gameplay, Interactive Sliding Storefront Doors & Vehicle Ride Camera
//
// Integrates ThreeRT's native Rapier 3D bridge (`__engine.physics(op, args)` & `__engine.physicsPoses()`,
// with a deterministic synchronized analytic fallback when running in standalone Node unit tests):
//   1. Fixed urban building, shop-interior wall & display-window Rapier colliders.
//   2. Four interactive / proximity-triggered sliding wooden-lattice & glass storefront doors (`E` key or `< 2.2 m`)
//      on Aoyama-Koji's furnished enterable shops:
//        - `w_cafe`    (Kissa Kagero Café, West side z = -27..-13.2)
//        - `w_books`   (Aoyama Shoten Bookstore, West side z = -13..-1.2)
//        - `w_gallery` (Gallery Aoyama, West side z = -1..+12.2)
//        - `e_ramen`   (Menya Kamogawa Ramen, East side z = -13..-3.4)
//      Sliding open shifts both the movable 3D door Group and its kinematic Rapier collider (`-1.02 m` along Z),
//      allowing the 1.66 m walking camera (`W/A/S/D`) to walk seamlessly from the wet street right inside
//      the warm furnished shop interior and back out!
//   3. Dynamic rigid-body street props (8 curbside safety cones & stacked izakaya crates) simulated by Rapier 3D
//      and responding to player capsule contact impulses.
//   4. Vehicle Ride-Along Camera Mode (`B` key): boards / cycles active moving Tokyo taxis & sedans on Aoyama-Koji,
//      inheriting live vehicle `(x, y, z, yaw)` plus 2-DOF spring-damper braking `pitchRad` & cornering `rollRad`.

import {
  BoxGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  type PerspectiveCamera,
  type Scene,
} from "@threert/scene";
import { BUILDINGS } from "./aoyama-specs.ts";
import { MeshBuilder, type V3 } from "./builder.ts";
import { streetGroundHeightAt } from "./crowd.ts";
import type { StreetMaterials } from "./materials.ts";
import type { TrafficSystem, VehicleTelemetrySnapshot } from "./traffic.ts";

interface NativePhysicsBridge {
  physics(op: string, args: Record<string, unknown>): string;
  physicsPoses?(): Float32Array;
}

function getNativePhysics(): NativePhysicsBridge | null {
  const eng = (globalThis as unknown as { __engine?: Partial<NativePhysicsBridge> }).__engine;
  return eng && typeof eng.physics === "function" ? (eng as NativePhysicsBridge) : null;
}

export interface Aabb3 {
  id: string;
  kind: "building" | "shop_wall" | "shop_glass" | "shop_ceiling" | "sliding_door";
  shopId?: string;
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

export interface EnterableShopDoor {
  shopId: string;
  label: string;
  side: "west" | "east";
  dir: 1 | -1;
  xFront: number;
  xShopFace: number;
  xSlide: number;
  xIntBack: number;
  shopZ0: number;
  shopZ1: number;
  doorW: number;
  doorZ0: number;
  doorZ1: number;
  groundY: number;
  ceilingY: number;
  doorHeight: number;
  slideStrokeM: number;
  openAmount: number; // 0 = closed, 1 = fully slid open
  targetOpen: number;
  manualOverride: "auto" | "open" | "closed";
  group: Group;
  rapierBodyId: number;
  rapierColliderId: number;
  dynamicBox: Aabb3;
}

export interface DynamicStreetProp {
  id: string;
  kind: "cone" | "crate";
  group: Group;
  rapierBodyId: number;
  rapierColliderId: number;
  slot: number;
  registeredInRapier: boolean;
  pos: V3;
  vel: V3;
  halfExtents: V3;
  groundY: number;
}

export interface RideCameraPose {
  active: boolean;
  vehicleIndex: number;
  vehicleId: string;
  vehicleKind: string;
  pos: V3;
  target: V3;
  up: V3;
  yaw: number;
  pitchRad: number;
  rollRad: number;
  speedMps: number;
}

export interface PhysicsRayHit {
  distance: number;
  point: V3;
  normal: V3;
  kind: Aabb3["kind"] | "rapier";
  id: string;
}

const ENTERABLE_IDS = new Set(["w_cafe", "w_books", "w_gallery", "e_ramen"]);

const SHOP_LABELS: Record<string, string> = {
  w_cafe: "Kissa Kagero Café",
  w_books: "Aoyama Shoten Bookstore",
  w_gallery: "Gallery Aoyama Lobby",
  e_ramen: "Menya Kamogawa Ramen",
};

export class PhysicsGameplaySystem {
  readonly rootGroup = new Group();
  readonly doors: EnterableShopDoor[] = [];
  readonly props: DynamicStreetProp[] = [];
  readonly staticBoxes: Aabb3[] = [];
  readonly nativeRapierActive: boolean;

  private nextBodyId = 100;
  private nextColliderId = 1000;
  private nextSlot = 0;
  private rideVehicleIndex: number | null = null;
  private totalDoorTransitions = 0;
  private totalPropImpulses = 0;

  constructor(scene: Scene, M: StreetMaterials) {
    this.rootGroup.name = "m8_physics_gameplay";
    scene.add(this.rootGroup);

    const bridge = getNativePhysics();
    this.nativeRapierActive = bridge !== null;
    if (bridge) {
      bridge.physics("gravity", { gravity: [0, -9.81, 0] });
    }

    this.buildStorefrontCollidersAndSlidingDoors(M, bridge);
    this.buildDynamicStreetProps(M, bridge);
  }

  get isRidingVehicle(): boolean {
    return this.rideVehicleIndex !== null;
  }

  get currentRideVehicleIndex(): number | null {
    return this.rideVehicleIndex;
  }

  private addStaticColliderBox(box: Aabb3, bridge: NativePhysicsBridge | null) {
    this.staticBoxes.push(box);
    if (bridge) {
      const cx = 0.5 * (box.minX + box.maxX);
      const cy = 0.5 * (box.minY + box.maxY);
      const cz = 0.5 * (box.minZ + box.maxZ);
      const hx = Math.max(0.02, 0.5 * (box.maxX - box.minX));
      const hy = Math.max(0.02, 0.5 * (box.maxY - box.minY));
      const hz = Math.max(0.02, 0.5 * (box.maxZ - box.minZ));
      const bid = this.nextBodyId++;
      const cid = this.nextColliderId++;
      bridge.physics("body", { id: bid, kind: "fixed", position: [cx, cy, cz] });
      bridge.physics("collider", {
        id: cid,
        body: bid,
        shape: { type: "box", halfExtents: [hx, hy, hz] },
        friction: 0.6,
      });
    }
  }

  private buildStorefrontCollidersAndSlidingDoors(M: StreetMaterials, bridge: NativePhysicsBridge | null) {
    const pierW = 0.62;
    const doorW = 1.05;
    const groundY = 0.14;
    const gfH = 3.85;

    for (const spec of BUILDINGS) {
      const isWest = spec.side === "west";
      const dir: 1 | -1 = isWest ? 1 : -1;
      const xFront = isWest ? -6.1 : 6.1;
      const xBack = xFront - dir * spec.depth;
      const zMin = Math.min(spec.z0, spec.z1);
      const zMax = Math.max(spec.z0, spec.z1);
      const bldgTopY = groundY + gfH + spec.floors * spec.floorH;

      if (!ENTERABLE_IDS.has(spec.id)) {
        // Solid non-enterable building volume (blocks player walking & occludes spatial audio rays!)
        this.addStaticColliderBox(
          {
            id: `bldg_${spec.id}`,
            kind: "building",
            minX: Math.min(xFront, xBack),
            minY: 0,
            minZ: zMin,
            maxX: Math.max(xFront, xBack),
            maxY: bldgTopY,
            maxZ: zMax,
          },
          bridge,
        );
        continue;
      }

      // Enterable ground-floor shop: build hollow 3D room colliders + glass display window + upper floors,
      // leaving ONLY the 1.05 m doorway [doorZ0, doorZ1] gated by the kinematic sliding door!
      const intDepth =
        spec.id === "w_gallery" ? 5.8 : spec.id === "w_cafe" ? 5.4 : spec.id === "w_books" ? 4.6 : 4.4;
      const xShopFace = xFront - dir * 0.45;
      const xIntBack = xFront - dir * (0.45 + intDepth);
      const shopZ0 = zMin + pierW;
      const shopZ1 = zMax - pierW;
      const doorZ1 = shopZ1 - 0.18;
      const doorZ0 = doorZ1 - doorW;
      const transomY = groundY + 2.68;

      // Upper stories above ground-floor shop ceiling (occludes upward sky/train rays when inside shop!)
      this.addStaticColliderBox(
        {
          id: `shop_upper_${spec.id}`,
          kind: "shop_ceiling",
          shopId: spec.id,
          minX: Math.min(xFront, xBack),
          minY: groundY + gfH - 0.42,
          minZ: zMin,
          maxX: Math.max(xFront, xBack),
          maxY: bldgTopY,
          maxZ: zMax,
        },
        bridge,
      );
      // Rear structural core behind shop interior
      this.addStaticColliderBox(
        {
          id: `shop_back_${spec.id}`,
          kind: "shop_wall",
          shopId: spec.id,
          minX: Math.min(xIntBack, xBack),
          minY: 0,
          minZ: zMin,
          maxX: Math.max(xIntBack, xBack),
          maxY: groundY + gfH,
          maxZ: zMax,
        },
        bridge,
      );
      // South & North masonry side piers
      this.addStaticColliderBox(
        {
          id: `shop_pierS_${spec.id}`,
          kind: "shop_wall",
          shopId: spec.id,
          minX: Math.min(xFront, xIntBack),
          minY: 0,
          minZ: zMin,
          maxX: Math.max(xFront, xIntBack),
          maxY: groundY + gfH,
          maxZ: shopZ0,
        },
        bridge,
      );
      this.addStaticColliderBox(
        {
          id: `shop_pierN_${spec.id}`,
          kind: "shop_wall",
          shopId: spec.id,
          minX: Math.min(xFront, xIntBack),
          minY: 0,
          minZ: shopZ1,
          maxX: Math.max(xFront, xIntBack),
          maxY: groundY + gfH,
          maxZ: zMax,
        },
        bridge,
      );
      // Fixed storefront display window glass & stallriser `[shopZ0 .. doorZ0]` + narrow jamb `[doorZ1 .. shopZ1]`
      this.addStaticColliderBox(
        {
          id: `shop_window_${spec.id}`,
          kind: "shop_glass",
          shopId: spec.id,
          minX: xShopFace - 0.10,
          minY: 0,
          minZ: shopZ0,
          maxX: xShopFace + 0.10,
          maxY: transomY,
          maxZ: doorZ0,
        },
        bridge,
      );
      this.addStaticColliderBox(
        {
          id: `shop_jamb_${spec.id}`,
          kind: "shop_wall",
          shopId: spec.id,
          minX: xShopFace - 0.10,
          minY: 0,
          minZ: doorZ1,
          maxX: xShopFace + 0.10,
          maxY: transomY,
          maxZ: shopZ1,
        },
        bridge,
      );

      // Build articulated Japanese Wooden-Lattice (Koshi/Shoji) & Specular Glass Sliding Door Group (`movable = true`)
      const doorH = transomY - groundY - 0.05; // ~2.49 m
      const xSlide = xShopFace + dir * 0.055;
      const zClosedCenter = 0.5 * (doorZ0 + doorZ1);

      const doorGroup = new Group();
      doorGroup.name = `sliding_door_${spec.id}`;
      doorGroup.movable = true;

      const woodMat = spec.trim === "cedar" ? M.cedarWood : spec.trim === "darkWood" ? M.darkWood : M.anodizedBronze;
      const frameBuilder = new MeshBuilder();
      const hw = doorW * 0.5;
      const hh = doorH * 0.5;
      const thick = 0.048;
      // Perimeter vertical stiles, top header rail, bottom kickplate & mid-rail
      frameBuilder.box(-thick * 0.5, -hh, -hw, thick * 0.5, hh, -hw + 0.075, 1);
      frameBuilder.box(-thick * 0.5, -hh, hw - 0.075, thick * 0.5, hh, hw, 1);
      frameBuilder.box(-thick * 0.5, hh - 0.085, -hw + 0.075, thick * 0.5, hh, hw - 0.075, 1);
      frameBuilder.box(-thick * 0.5, -hh, -hw + 0.075, thick * 0.5, -hh + 0.28, hw - 0.075, 1);
      frameBuilder.box(-thick * 0.5, -0.18, -hw + 0.075, thick * 0.5, -0.11, hw - 0.075, 1);
      // Traditional Japanese vertical & horizontal kumiko / koshi lattice muntins
      for (const lz of [-0.26, 0.0, 0.26]) {
        frameBuilder.box(-0.016, -hh + 0.28, lz - 0.011, 0.016, hh - 0.085, lz + 0.011, 1);
      }
      for (const ly of [-0.62, 0.34, 0.78]) {
        frameBuilder.box(-0.015, ly - 0.011, -hw + 0.075, 0.015, ly + 0.011, hw - 0.075, 1);
      }
      const frameMesh = new Mesh(frameBuilder.toGeometry(), woodMat);
      frameMesh.name = `sliding_door_frame_${spec.id}`;
      doorGroup.add(frameMesh);

      // Clear reflective glass pane inside sliding door
      const glassGeo = new BoxGeometry(0.012, doorH - 0.34, doorW - 0.14);
      const glassMesh = new Mesh(glassGeo, M.shopGlass);
      glassMesh.position.set(0, 0.08, 0);
      doorGroup.add(glassMesh);

      // Dual-sided brushed brass vertical pull handles (exterior & interior)
      const handleBuilder = new MeshBuilder();
      for (const sideSign of [-1, 1]) {
        const hx = sideSign * (thick * 0.5 + 0.028);
        const hz = hw - 0.14;
        handleBuilder.cylinder(hx, -0.04, hz, 0.013, 0.013, 0.36, 8);
        handleBuilder.box(
          Math.min(0, hx),
          0.11,
          hz - 0.01,
          Math.max(0, hx),
          0.135,
          hz + 0.01,
          1,
        );
        handleBuilder.box(
          Math.min(0, hx),
          -0.215,
          hz - 0.01,
          Math.max(0, hx),
          -0.19,
          hz + 0.01,
          1,
        );
      }
      const handleMesh = new Mesh(handleBuilder.toGeometry(), M.warmBrass);
      doorGroup.add(handleMesh);

      const centerY = groundY + 0.04 + hh;
      doorGroup.position.set(xSlide, centerY, zClosedCenter);
      this.rootGroup.add(doorGroup);

      // Register kinematic Rapier 3D body & box collider for the sliding door
      const rapierBodyId = this.nextBodyId++;
      const rapierColliderId = this.nextColliderId++;
      if (bridge) {
        bridge.physics("body", {
          id: rapierBodyId,
          kind: "kinematic",
          position: [xSlide, centerY, zClosedCenter],
        });
        bridge.physics("collider", {
          id: rapierColliderId,
          body: rapierBodyId,
          shape: { type: "box", halfExtents: [0.045, hh, hw] },
          friction: 0.4,
        });
      }

      const dynamicBox: Aabb3 = {
        id: `sliding_door_${spec.id}`,
        kind: "sliding_door",
        shopId: spec.id,
        minX: xSlide - 0.055,
        minY: groundY,
        minZ: doorZ0,
        maxX: xSlide + 0.055,
        maxY: transomY,
        maxZ: doorZ1,
      };

      this.doors.push({
        shopId: spec.id,
        label: SHOP_LABELS[spec.id] ?? spec.id,
        side: spec.side,
        dir,
        xFront,
        xShopFace,
        xSlide,
        xIntBack,
        shopZ0,
        shopZ1,
        doorW,
        doorZ0,
        doorZ1,
        groundY,
        ceilingY: groundY + gfH - 0.42,
        doorHeight: doorH,
        slideStrokeM: 1.03,
        openAmount: 0,
        targetOpen: 0,
        manualOverride: "auto",
        group: doorGroup,
        rapierBodyId,
        rapierColliderId,
        dynamicBox,
      });
    }

    // Add Lantern Alley (Yokocho: x in [6.1..27.3], z in [3.8..9.6]) north & south canyon walls for acoustic & walk bounds
    this.addStaticColliderBox(
      { id: "alley_wall_south", kind: "building", minX: 6.1, minY: 0, minZ: 0.5, maxX: 27.5, maxY: 11.5, maxZ: 3.85 },
      bridge,
    );
    this.addStaticColliderBox(
      { id: "alley_wall_north", kind: "building", minX: 6.1, minY: 0, minZ: 9.55, maxX: 27.5, maxY: 11.5, maxZ: 13.0 },
      bridge,
    );
    this.addStaticColliderBox(
      { id: "alley_wall_east_end", kind: "building", minX: 26.2, minY: 0, minZ: 3.5, maxX: 28.0, maxY: 11.5, maxZ: 9.9 },
      bridge,
    );
  }

  private buildDynamicStreetProps(M: StreetMaterials, bridge: NativePhysicsBridge | null) {
    // Ground floor slab in Rapier so dynamic rigid-body street props rest & bounce realistically on sidewalks
    if (bridge) {
      const floorBid = this.nextBodyId++;
      const floorCid = this.nextColliderId++;
      bridge.physics("body", { id: floorBid, kind: "fixed", position: [0, -0.36, 0] });
      bridge.physics("collider", {
        id: floorCid,
        body: floorBid,
        shape: { type: "box", halfExtents: [60, 0.5, 80] },
        friction: 0.75,
        restitution: 0.15,
      });
    }

    const coneMat = new MeshStandardMaterial({ name: "m8_safety_cone", color: 0xd94826, roughness: 0.42 });
    const bandMat = new MeshStandardMaterial({ name: "m8_cone_band", color: 0xf2f0ea, roughness: 0.35 });
    const crateMat = new MeshStandardMaterial({ name: "m8_izakaya_crate", color: 0xc8962e, roughness: 0.62 });

    const propPlacements: { id: string; kind: "cone" | "crate"; x: number; z: number }[] = [
      { id: "cone_cafe_south", kind: "cone", x: -5.55, z: -15.65 },
      { id: "cone_books_curb", kind: "cone", x: -5.50, z: -3.65 },
      { id: "cone_ramen_curb", kind: "cone", x: 5.52, z: -5.85 },
      { id: "cone_alley_mouth", kind: "cone", x: 5.65, z: 3.95 },
      { id: "crate_alley_01", kind: "crate", x: 7.45, z: 4.35 },
      { id: "crate_alley_02", kind: "crate", x: 7.95, z: 4.38 },
      { id: "crate_ramen_01", kind: "crate", x: 5.72, z: -11.6 },
      { id: "cone_gallery_north", kind: "cone", x: -5.52, z: 9.65 },
    ];

    const coneBodyGeo = new CylinderGeometry(0.035, 0.14, 0.62, 10);
    const coneBaseGeo = new BoxGeometry(0.34, 0.04, 0.34);
    const coneBandGeo = new CylinderGeometry(0.062, 0.092, 0.14, 10);
    const crateGeo = new BoxGeometry(0.42, 0.32, 0.34);

    for (const p of propPlacements) {
      const gy = streetGroundHeightAt(p.x, p.z);
      const halfExt: V3 = p.kind === "cone" ? [0.17, 0.33, 0.17] : [0.21, 0.16, 0.17];
      const g = new Group();
      g.name = `phys_prop_${p.id}`;
      g.movable = true;

      if (p.kind === "cone") {
        const baseM = new Mesh(coneBaseGeo, coneMat);
        baseM.position.set(0, -0.31, 0);
        const bodyM = new Mesh(coneBodyGeo, coneMat);
        const bandM = new Mesh(coneBandGeo, bandMat);
        bandM.position.set(0, 0.08, 0);
        g.add(baseM);
        g.add(bodyM);
        g.add(bandM);
      } else {
        const crateM = new Mesh(crateGeo, crateMat);
        g.add(crateM);
      }

      const startY = gy + halfExt[1];
      g.position.set(p.x, startY, p.z);
      this.rootGroup.add(g);

      const bid = this.nextBodyId++;
      const cid = this.nextColliderId++;
      const slot = this.nextSlot++;

      this.props.push({
        id: p.id,
        kind: p.kind,
        group: g,
        rapierBodyId: bid,
        rapierColliderId: cid,
        slot,
        registeredInRapier: false,
        pos: [p.x, startY, p.z],
        vel: [0, 0, 0],
        halfExtents: halfExt,
        groundY: gy,
      });
    }
  }

  private ensureDynamicPropsInRapier(bridge: NativePhysicsBridge) {
    for (const p of this.props) {
      if (p.registeredInRapier) continue;
      try {
        bridge.physics("body", {
          id: p.rapierBodyId,
          kind: "dynamic",
          object: p.group.id,
          slot: p.slot,
          position: [p.pos[0], p.pos[1], p.pos[2]],
          linearDamping: 1.8,
          angularDamping: 2.2,
        });
        bridge.physics("collider", {
          id: p.rapierColliderId,
          body: p.rapierBodyId,
          shape: { type: "box", halfExtents: p.halfExtents },
          mass: p.kind === "cone" ? 2.4 : 4.5,
          friction: 0.65,
          restitution: 0.18,
        });
        p.registeredInRapier = true;
      } catch {
        // Scene objects are uploaded to Rust World right after setup() returns; first live frame registers them cleanly
        return;
      }
    }
  }

  /** Toggles manual door open/close on the nearest storefront door within `maxDistM` (`E` key). */
  interactNearestDoor(playerPos: V3, maxDistM = 3.6): EnterableShopDoor | null {
    let best: EnterableShopDoor | null = null;
    let bestD = maxDistM;
    for (const d of this.doors) {
      const dz = 0.5 * (d.doorZ0 + d.doorZ1) - playerPos[2];
      const dx = d.xSlide - playerPos[0];
      const dy = Math.max(0, Math.abs(playerPos[1] - (d.groundY + 1.5)) - 1.5);
      const dist = Math.hypot(dx, dy, dz);
      if (dist < bestD) {
        bestD = dist;
        best = d;
      }
    }
    if (!best) return null;

    if (best.openAmount > 0.5) {
      best.manualOverride = "closed";
      best.targetOpen = 0;
    } else {
      best.manualOverride = "open";
      best.targetOpen = 1;
    }
    this.totalDoorTransitions++;
    return best;
  }

  /** Deterministically sets or snaps a shop door's state (for automated tests & verification shots). */
  setDoorState(
    shopId: string,
    mode: "auto" | "open" | "closed",
    snapImmediate = false,
  ): EnterableShopDoor | null {
    const d = this.doors.find((item) => item.shopId === shopId) ?? null;
    if (!d) return null;
    d.manualOverride = mode;
    if (mode === "open") d.targetOpen = 1;
    else if (mode === "closed") d.targetOpen = 0;
    if (snapImmediate && mode !== "auto") {
      d.openAmount = d.targetOpen;
      this.syncSingleDoorPose(d, getNativePhysics(), true);
    }
    this.totalDoorTransitions++;
    return d;
  }

  private syncSingleDoorPose(d: EnterableShopDoor, bridge: NativePhysicsBridge | null, snapPose: boolean) {
    // Slide along -Z (parallel to storefront display window)
    const slideZ = -d.openAmount * d.slideStrokeM;
    const z0 = d.doorZ0 + slideZ;
    const z1 = d.doorZ1 + slideZ;
    const zCenter = 0.5 * (z0 + z1);
    const yCenter = d.groundY + 0.04 + d.doorHeight * 0.5;

    d.group.position.set(d.xSlide, yCenter, zCenter);
    d.dynamicBox.minZ = z0;
    d.dynamicBox.maxZ = z1;

    if (bridge) {
      bridge.physics(snapPose ? "pose" : "target", {
        body: d.rapierBodyId,
        position: [d.xSlide, yCenter, zCenter],
        rotation: [0, 0, 0, 1],
      });
    }
  }

  /** Updates proximity-triggered sliding doors (`< 2.2 m`), dynamic Rapier street props, and capsule impulses. */
  update(dt: number, playerPos: V3, walkingMode: boolean) {
    const bridge = getNativePhysics();
    const stepDt = Math.max(0, Math.min(0.1, dt));

    // 1. Proximity & manual sliding storefront door animation (< 2.2 m auto-open!)
    for (const d of this.doors) {
      const doorCenterZ = 0.5 * (d.doorZ0 + d.doorZ1);
      const distToDoorway = Math.hypot(playerPos[0] - d.xShopFace, playerPos[2] - doorCenterZ);
      const nearHeight = playerPos[1] >= d.groundY - 0.5 && playerPos[1] <= d.ceilingY + 0.6;

      // Reset manual close override once player walks away > 3.2 m
      if (d.manualOverride === "closed" && distToDoorway > 3.2) {
        d.manualOverride = "auto";
      }

      if (d.manualOverride === "open") {
        d.targetOpen = 1;
      } else if (d.manualOverride === "closed") {
        d.targetOpen = 0;
      } else {
        // Hysteresis proximity trigger: auto-opens within < 2.20 m, stays open inside doorway/threshold up to 2.55 m
        const threshold = d.openAmount > 0.35 ? 2.55 : 2.20;
        d.targetOpen = nearHeight && distToDoorway < threshold ? 1 : 0;
      }

      const prev = d.openAmount;
      if (stepDt > 0) {
        const speed = 2.85; // ~0.35 s smooth slide stroke
        if (d.openAmount < d.targetOpen) {
          d.openAmount = Math.min(d.targetOpen, d.openAmount + speed * stepDt);
        } else if (d.openAmount > d.targetOpen) {
          d.openAmount = Math.max(d.targetOpen, d.openAmount - speed * stepDt);
        }
      }
      if ((prev < 0.5 && d.openAmount >= 0.5) || (prev >= 0.5 && d.openAmount < 0.5)) {
        this.totalDoorTransitions++;
      }
      if (Math.abs(d.openAmount - prev) > 1e-5) {
        this.syncSingleDoorPose(d, bridge, false);
      }
    }

    // 2. Dynamic rigid-body street props: lazy World-object slot binding + pose readback from Rapier 3D
    if (bridge) {
      this.ensureDynamicPropsInRapier(bridge);
    }
    const poses = bridge?.physicsPoses?.() ?? null;
    for (const p of this.props) {
      if (p.registeredInRapier && poses && p.slot * 7 + 7 <= poses.length) {
        const at = p.slot * 7;
        const px = poses[at];
        const py = poses[at + 1];
        const pz = poses[at + 2];
        const qx = poses[at + 3];
        const qy = poses[at + 4];
        const qz = poses[at + 5];
        const qw = poses[at + 6];
        if (Number.isFinite(px) && Number.isFinite(py) && Number.isFinite(pz) && py > -5) {
          p.pos[0] = px;
          p.pos[1] = py;
          p.pos[2] = pz;
          p.group.position.set(px, py, pz);
          p.group.quaternion.set(qx, qy, qz, qw);
        }
      } else if (stepDt > 0) {
        // Pure-TS damped rigid-body integration fallback for standalone Node unit tests
        p.vel[1] -= 9.81 * stepDt;
        p.pos[0] += p.vel[0] * stepDt;
        p.pos[1] += p.vel[1] * stepDt;
        p.pos[2] += p.vel[2] * stepDt;
        const floorY = streetGroundHeightAt(p.pos[0], p.pos[2]) + p.halfExtents[1];
        if (p.pos[1] < floorY) {
          p.pos[1] = floorY;
          p.vel[1] = 0;
          const damp = Math.exp(-5.5 * stepDt);
          p.vel[0] *= damp;
          p.vel[2] *= damp;
        }
        p.group.position.set(p.pos[0], p.pos[1], p.pos[2]);
      }

      if (walkingMode && Math.abs(playerPos[1] - (p.pos[1] + 1.2)) < 1.6) {
        const dx = p.pos[0] - playerPos[0];
        const dz = p.pos[2] - playerPos[2];
        const dist = Math.hypot(dx, dz);
        const contactR = 0.28 + Math.max(p.halfExtents[0], p.halfExtents[2]);
        if (dist > 1e-4 && dist < contactR) {
          const nx = dx / dist;
          const nz = dz / dist;
          const pushJ = 4.2;
          if (bridge && p.registeredInRapier) {
            bridge.physics("impulse", {
              body: p.rapierBodyId,
              impulse: [nx * pushJ, 0.65, nz * pushJ],
            });
          } else {
            p.vel[0] += nx * 2.2;
            p.vel[1] += 0.45;
            p.vel[2] += nz * 2.2;
          }
          this.totalPropImpulses++;
        }
      }
    }
  }

  /**
   * Resolves horizontal player capsule (`radius = 0.25 m`) movement against all building facades, glass display
   * windows, shop interior walls, and live kinematic sliding doors (allowing seamless entry when door is open!).
   */
  resolvePlayerWalk(prevX: number, prevZ: number, desiredX: number, desiredZ: number): [number, number] {
    const r = 0.25;
    // Outer street walkable neighborhood envelope (including full interior depths up to x in [-12.2..+26.0])
    let x = Math.max(-12.2, Math.min(25.8, desiredX));
    let z = Math.max(-42.5, Math.min(43.5, desiredZ));

    // Query Rapier capsule overlap when native bridge is active (validates live Rapier world sync)
    const bridge = getNativePhysics();
    if (bridge) {
      bridge.physics("overlap", {
        shape: { type: "capsule", halfHeight: 0.55, radius: r },
        position: [x, 1.05, z],
        rotation: [0, 0, 0, 1],
      });
    }

    // Sub-step & resolve sliding contact against all active ground-level wall, window & sliding-door AABBs
    const pushOutOfBox = (bx: Aabb3) => {
      if (bx.minY > 2.1 || bx.maxY < 0.25) return;
      const exMinX = bx.minX - r;
      const exMaxX = bx.maxX + r;
      const exMinZ = bx.minZ - r;
      const exMaxZ = bx.maxZ + r;
      if (x <= exMinX || x >= exMaxX || z <= exMinZ || z >= exMaxZ) return;

      const penLeft = x - exMinX;
      const penRight = exMaxX - x;
      const penSouth = z - exMinZ;
      const penNorth = exMaxZ - z;
      const minPen = Math.min(penLeft, penRight, penSouth, penNorth);
      if (minPen === penLeft) x = exMinX;
      else if (minPen === penRight) x = exMaxX;
      else if (minPen === penSouth) z = exMinZ;
      else z = exMaxZ;
    };

    // Two relaxation iterations prevent corner wedging while sliding smoothly along walls & door jambs
    for (let iter = 0; iter < 2; iter++) {
      for (let i = 0; i < this.staticBoxes.length; i++) {
        pushOutOfBox(this.staticBoxes[i]);
      }
      for (let i = 0; i < this.doors.length; i++) {
        pushOutOfBox(this.doors[i].dynamicBox);
      }
    }

    if (!Number.isFinite(x) || !Number.isFinite(z)) {
      return [prevX, prevZ];
    }
    return [x, z];
  }

  /** Returns the shop ID if `(x, y, z)` is currently inside one of the 4 enterable ground-floor shops. */
  getContainingShop(pos: V3): EnterableShopDoor | null {
    for (const d of this.doors) {
      const minX = Math.min(d.xShopFace, d.xIntBack);
      const maxX = Math.max(d.xShopFace, d.xIntBack);
      if (
        pos[0] >= minX &&
        pos[0] <= maxX &&
        pos[2] >= d.shopZ0 &&
        pos[2] <= d.shopZ1 &&
        pos[1] >= d.groundY - 0.2 &&
        pos[1] <= d.ceilingY + 0.2
      ) {
        return d;
      }
    }
    return null;
  }

  /** Casts a 3D ray against synchronized architectural/door AABBs (and optionally native Rapier colliders). */
  castRay(origin: V3, direction: V3, maxDist = 120, analyticOnly = false): PhysicsRayHit | null {
    const dLen = Math.hypot(direction[0], direction[1], direction[2]);
    if (dLen < 1e-6) return null;
    const dx = direction[0] / dLen;
    const dy = direction[1] / dLen;
    const dz = direction[2] / dLen;

    let bestT = maxDist;
    let bestHit: PhysicsRayHit | null = null;

    const testBox = (b: Aabb3) => {
      let tmin = 0.02;
      let tmax = bestT;
      let hitAxis = 0;
      let hitSign = 1;

      const axes: [number, number, number, number][] = [
        [origin[0], dx, b.minX, b.maxX],
        [origin[1], dy, b.minY, b.maxY],
        [origin[2], dz, b.minZ, b.maxZ],
      ];
      for (let a = 0; a < 3; a++) {
        const [ro, rd, bmin, bmax] = axes[a];
        if (Math.abs(rd) < 1e-7) {
          if (ro < bmin || ro > bmax) return;
        } else {
          const inv = 1 / rd;
          let t1 = (bmin - ro) * inv;
          let t2 = (bmax - ro) * inv;
          let sgn = -1;
          if (t1 > t2) {
            const tmp = t1;
            t1 = t2;
            t2 = tmp;
            sgn = 1;
          }
          if (t1 > tmin) {
            tmin = t1;
            hitAxis = a;
            hitSign = sgn;
          }
          if (t2 < tmax) tmax = t2;
          if (tmin > tmax) return;
        }
      }
      if (tmin < bestT && tmin >= 0.02) {
        bestT = tmin;
        const n: V3 = [0, 0, 0];
        n[hitAxis] = hitSign;
        bestHit = {
          distance: tmin,
          point: [origin[0] + dx * tmin, origin[1] + dy * tmin, origin[2] + dz * tmin],
          normal: n,
          kind: b.kind,
          id: b.id,
        };
      }
    };

    for (let i = 0; i < this.staticBoxes.length; i++) testBox(this.staticBoxes[i]);
    for (let i = 0; i < this.doors.length; i++) testBox(this.doors[i].dynamicBox);

    const bridge = analyticOnly ? null : getNativePhysics();
    if (bridge) {
      const raw = JSON.parse(
        bridge.physics("ray", { origin, direction: [dx, dy, dz], max: maxDist }),
      ) as { distance: number; point: V3; normal: V3 } | null;
      if (raw && raw.distance >= 0.05 && raw.distance < bestT) {
        bestT = raw.distance;
        bestHit = {
          distance: raw.distance,
          point: raw.point,
          normal: raw.normal,
          kind: "rapier",
          id: "rapier_collider",
        };
      }
    }

    return bestHit;
  }

  // ===========================================================================
  // `B` Key Vehicle Ride-Along Camera Mode
  // ===========================================================================

  /** Cycles boarding through active moving Tokyo taxis & sedans on Aoyama-Koji, or unboards back to walking. */
  cycleRideVehicle(traffic: TrafficSystem | null, playerPos: V3): VehicleTelemetrySnapshot | null {
    if (!traffic) {
      this.rideVehicleIndex = null;
      return null;
    }
    const snaps = traffic.getVehicleSnapshots();
    if (snaps.length === 0) {
      this.rideVehicleIndex = null;
      return null;
    }

    if (this.rideVehicleIndex === null) {
      // First press: board the closest taxi or sedan on Aoyama-Koji
      let bestIdx = 0;
      let bestScore = Infinity;
      for (let i = 0; i < snaps.length; i++) {
        const v = snaps[i];
        const dist = Math.hypot(v.x - playerPos[0], v.z - playerPos[2]);
        const taxiBonus = v.kind.includes("taxi") ? -8.0 : 0;
        const movingBonus = v.speed > 0.5 ? -4.0 : 0;
        const score = dist + taxiBonus + movingBonus;
        if (score < bestScore) {
          bestScore = score;
          bestIdx = i;
        }
      }
      this.rideVehicleIndex = bestIdx;
      return snaps[bestIdx];
    }

    // Cycle through up to 4 preferred street taxis/sedans, then unboard cleanly on wrap
    const nextIdx = this.rideVehicleIndex + 1;
    if (nextIdx >= snaps.length) {
      this.rideVehicleIndex = null;
      return null;
    }
    this.rideVehicleIndex = nextIdx;
    return snaps[nextIdx];
  }

  setRideVehicle(index: number | null) {
    this.rideVehicleIndex = index;
  }

  /**
   * Computes & applies the live ride-along camera pose coupled to the boarded vehicle's `(x, y, z, yaw)`
   * and 2-DOF spring-damper `pitchRad` (braking nose-dive / accel squat) & `rollRad` (cornering roll).
   */
  applyRideCamera(
    traffic: TrafficSystem | null,
    camera: PerspectiveCamera,
    lookYawOffset = 0,
    lookPitchOffset = 0,
  ): RideCameraPose | null {
    if (this.rideVehicleIndex === null || !traffic) return null;
    const snaps = traffic.getVehicleSnapshots();
    if (snaps.length === 0) {
      this.rideVehicleIndex = null;
      return null;
    }
    const idx = ((this.rideVehicleIndex % snaps.length) + snaps.length) % snaps.length;
    const v = snaps[idx];

    // Vehicle heading in TrafficSystem uses `hx = sin(yaw), hz = cos(yaw)`
    const hx = Math.sin(v.yaw);
    const hz = Math.cos(v.yaw);
    const rx = hz;
    const rz = -hx;

    // Coupled 2-DOF chassis suspension offset (hood/windshield-dash Japanese right-hand cabin eye mount)
    const mountFwd = 0.28;
    const mountRight = 0.30;
    const mountUp = 1.28 - v.pitchRad * mountFwd - v.rollRad * mountRight;

    const pos: V3 = [
      v.x + hx * mountFwd + rx * mountRight,
      v.y + mountUp,
      v.z + hz * mountFwd + rz * mountRight,
    ];

    // Coupled pitch (braking nose-dive pitches view downward: `-v.pitchRad`) + user free-look offset
    const coupledPitch = -v.pitchRad * 1.35 - 0.025 + lookPitchOffset;
    const coupledYawAz = Math.atan2(hz, hx) + lookYawOffset;
    const cp = Math.cos(coupledPitch);
    const lookDir: V3 = [
      Math.cos(coupledYawAz) * cp,
      Math.sin(coupledPitch),
      Math.sin(coupledYawAz) * cp,
    ];
    const target: V3 = [
      pos[0] + lookDir[0] * 12.0,
      pos[1] + lookDir[1] * 12.0,
      pos[2] + lookDir[2] * 12.0,
    ];

    // Apply cornering body roll (`v.rollRad`) to camera.up before lookAt!
    const sinR = Math.sin(v.rollRad * 1.4);
    const cosR = Math.cos(v.rollRad * 1.4);
    const up: V3 = [rx * sinR, cosR, rz * sinR];

    camera.up.set(up[0], up[1], up[2]);
    camera.position.set(pos[0], pos[1], pos[2]);
    camera.lookAt(target[0], target[1], target[2]);

    return {
      active: true,
      vehicleIndex: idx,
      vehicleId: v.id,
      vehicleKind: v.kind,
      pos,
      target,
      up,
      yaw: v.yaw,
      pitchRad: v.pitchRad,
      rollRad: v.rollRad,
      speedMps: v.speed,
    };
  }

  getTelemetry(playerPos: V3) {
    const inside = this.getContainingShop(playerPos);
    return {
      nativeRapierActive: this.nativeRapierActive,
      insideShopId: inside?.shopId ?? null,
      insideShopLabel: inside?.label ?? null,
      rideVehicleIndex: this.rideVehicleIndex,
      totalDoorTransitions: this.totalDoorTransitions,
      totalPropImpulses: this.totalPropImpulses,
      doors: this.doors.map((d) => ({
        shopId: d.shopId,
        label: d.label,
        openAmount: +d.openAmount.toFixed(3),
        manualOverride: d.manualOverride,
        doorZRange: [+d.dynamicBox.minZ.toFixed(3), +d.dynamicBox.maxZ.toFixed(3)] as [number, number],
      })),
      dynamicPropsCount: this.props.length,
    };
  }

  formatSummary(playerPos: V3): string {
    const t = this.getTelemetry(playerPos);
    const doorStr = t.doors.map((d) => `${d.shopId}=${Math.round(d.openAmount * 100)}%`).join(", ");
    return (
      `[Physics Gameplay] rapier=${t.nativeRapierActive ? "native" : "analytic"} · ` +
      `insideShop=${t.insideShopId ?? "street"} · rideVehicle=${t.rideVehicleIndex ?? "off"} · ` +
      `doors=[${doorStr}] · props=${t.dynamicPropsCount} (impulses=${t.totalPropImpulses})`
    );
  }
}
