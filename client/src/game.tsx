import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { Crosshair, Heart, Mic, MessageCircle, Trophy, Users, Volume2, VolumeX, X, ArrowUp } from "lucide-react";
import { api, type ApiResponse } from "./api";

export type Room = NonNullable<ApiResponse<typeof api, "getRoom">["room"]>;
type Fighter = { key: string; name: string; color: string; x: number; z: number; ry: number; hp: number; alive: boolean; kills: number };

const ISLAND_R = 60;
const QUICK_CHAT = ["Come here! 🙋", "Enemy spotted! 👀", "Help me! 🆘", "Nice one! 🔥", "GG! 🏆", "Let's gooo! 🚀"];

// Side-view rifle glyph (lucide has no gun icon) so the fire button reads
// as a gun button at a glance.
function GunIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 72 44" fill="currentColor" className={className} aria-hidden="true">
      <polygon points="2,14 14,10 16,20 8,28 2,28" />
      <rect x="14" y="12" width="44" height="7" rx="2" />
      <rect x="56" y="14" width="14" height="3.5" />
      <rect x="66" y="12.5" width="4" height="6.5" rx="1" />
      <rect x="34" y="6" width="5" height="6" rx="1" />
      <polygon points="34,19 42,19 40,34 32,34" />
      <polygon points="20,19 26,19 23,31 17,31" />
      <polygon points="48,19 53,19 52,27 47,27" />
    </svg>
  );
}

function zoneRadius(elapsed: number): number {
  if (elapsed < 25) return ISLAND_R;
  if (elapsed < 160) return ISLAND_R - ((elapsed - 25) / 135) * (ISLAND_R - 10);
  if (elapsed < 230) return 10 - ((elapsed - 160) / 70) * 6;
  return 4;
}

function makeLabel(name: string, color: string): { sprite: THREE.Sprite; redraw: (hp: number, alive: boolean) => void } {
  const canvas = document.createElement("canvas");
  canvas.width = 256; canvas.height = 80;
  const tex = new THREE.CanvasTexture(canvas);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  sprite.scale.set(3.4, 1.06, 1);
  sprite.position.y = 3.1;
  const redraw = (hp: number, alive: boolean) => {
    const g = canvas.getContext("2d");
    if (!g) return;
    g.clearRect(0, 0, 256, 80);
    g.font = "800 30px 'Baloo 2', sans-serif";
    g.textAlign = "center";
    g.lineWidth = 6; g.strokeStyle = "rgba(6,20,40,0.85)";
    const label = alive ? name : `💀 ${name}`;
    g.strokeText(label, 128, 32);
    g.fillStyle = "#fff";
    g.fillText(label, 128, 32);
    g.fillStyle = "rgba(6,20,40,0.7)";
    g.beginPath(); g.roundRect(48, 44, 160, 16, 8); g.fill();
    g.fillStyle = hp > 35 ? "#4ade80" : "#fb4d6d";
    if (hp > 0) { g.beginPath(); g.roundRect(50, 46, 156 * (hp / 100), 12, 6); g.fill(); }
    void color;
    tex.needsUpdate = true;
  };
  redraw(100, true);
  return { sprite, redraw };
}

type CharRig = {
  group: THREE.Group;
  legL: THREE.Mesh; legR: THREE.Mesh; armR: THREE.Group; body: THREE.Group;
  redraw: (hp: number, alive: boolean) => void;
  lastHp: number; lastAlive: boolean; walkPhase: number;
};

function makeCharacter(color: string, name: string): CharRig {
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);
  const mat = (c: string, rough = 0.55) => new THREE.MeshStandardMaterial({ color: new THREE.Color(c), roughness: rough, metalness: 0 });
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.42, 0.55, 6, 14), mat(color));
  torso.position.y = 1.25; torso.castShadow = true; body.add(torso);
  const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.46, 0.18, 16), mat("#1e293b"));
  belt.position.y = 0.92; body.add(belt);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.36, 20, 16), mat("#f2c094", 0.65));
  head.position.y = 2.05; head.castShadow = true; body.add(head);
  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.39, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.45), mat(color));
  cap.position.y = 2.12; body.add(cap);
  const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.34, 0.06, 14), mat("#1e293b"));
  brim.position.set(0, 2.22, 0.38); brim.rotation.x = 0.25; body.add(brim);
  // eyes
  for (const sx of [-0.13, 0.13]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 8), mat("#111827", 0.3));
    eye.position.set(sx, 2.08, 0.33); body.add(eye);
  }
  const pack = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.7, 0.3), mat("#f59e0b"));
  pack.position.set(0, 1.35, -0.48); pack.castShadow = true; body.add(pack);
  const legGeo = new THREE.CapsuleGeometry(0.16, 0.45, 4, 10);
  const legL = new THREE.Mesh(legGeo, mat("#334155"));
  legL.position.set(-0.2, 0.48, 0); legL.castShadow = true; body.add(legL);
  const legR = new THREE.Mesh(legGeo, mat("#334155"));
  legR.position.set(0.2, 0.48, 0); legR.castShadow = true; body.add(legR);
  const armL = new THREE.Mesh(new THREE.CapsuleGeometry(0.13, 0.4, 4, 10), mat(color));
  armL.position.set(-0.55, 1.3, 0.1); armL.rotation.z = 0.5; armL.rotation.x = -0.7; body.add(armL);
  const armR = new THREE.Group();
  armR.position.set(0.52, 1.55, 0);
  const armMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.13, 0.4, 4, 10), mat(color));
  armMesh.position.set(0, -0.1, 0.25); armMesh.rotation.x = -1.2; armR.add(armMesh);
  const gun = new THREE.Group();
  const gunBody = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.18, 0.85), mat("#111827", 0.35));
  gun.add(gunBody);
  const gunTip = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.3, 8), mat("#facc15", 0.3));
  gunTip.rotation.x = Math.PI / 2; gunTip.position.z = 0.55; gun.add(gunTip);
  const mag = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.3, 0.14), mat("#475569", 0.4));
  mag.position.set(0, -0.2, 0.05); gun.add(mag);
  gun.position.set(0, -0.18, 0.55);
  armR.add(gun);
  body.add(armR);
  const label = makeLabel(name, color);
  group.add(label.sprite);
  return { group, legL, legR, armR, body, redraw: label.redraw, lastHp: 100, lastAlive: true, walkPhase: Math.random() * 6 };
}

function buildIsland(scene: THREE.Scene): { colliders: { x: number; z: number; r: number }[]; medkits: THREE.Group[] } {
  const colliders: { x: number; z: number; r: number }[] = [];
  const mat = (c: string, rough = 0.8) => new THREE.MeshStandardMaterial({ color: new THREE.Color(c), roughness: rough, metalness: 0 });
  // water
  const water = new THREE.Mesh(new THREE.CircleGeometry(240, 48), new THREE.MeshStandardMaterial({ color: new THREE.Color("#0ea5e9"), roughness: 0.25, metalness: 0.1 }));
  water.rotation.x = -Math.PI / 2; water.position.y = -0.7; scene.add(water);
  // sand + grass
  const sand = new THREE.Mesh(new THREE.CylinderGeometry(66, 70, 1.6, 56), mat("#fde68a", 0.95));
  sand.position.y = -0.8; sand.receiveShadow = true; scene.add(sand);
  const grass = new THREE.Mesh(new THREE.CylinderGeometry(60, 63, 1.4, 56), mat("#4ade80", 0.95));
  grass.position.y = -0.55; grass.receiveShadow = true; scene.add(grass);
  const grassTop = new THREE.Mesh(new THREE.CircleGeometry(60, 56), mat("#22c55e", 0.95));
  grassTop.rotation.x = -Math.PI / 2; grassTop.position.y = 0.16; grassTop.receiveShadow = true; scene.add(grassTop);
  // centre plaza
  const plaza = new THREE.Mesh(new THREE.CircleGeometry(9, 32), mat("#fbbf24", 0.9));
  plaza.rotation.x = -Math.PI / 2; plaza.position.y = 0.2; plaza.receiveShadow = true; scene.add(plaza);

  const rand = (() => { let s = 42; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; })();
  // trees
  for (let i = 0; i < 46; i++) {
    const a = rand() * Math.PI * 2;
    const r = 14 + rand() * 42;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    const tree = new THREE.Group();
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.4, 1.8, 8), mat("#92400e"));
    trunk.position.y = 0.9; trunk.castShadow = true; tree.add(trunk);
    const greens = ["#16a34a", "#15803d", "#22c55e"];
    for (let j = 0; j < 3; j++) {
      const blob = new THREE.Mesh(new THREE.SphereGeometry(1.5 - j * 0.32, 12, 10), mat(greens[j % 3] ?? "#16a34a"));
      blob.position.set((rand() - 0.5) * 0.7, 2.4 + j * 0.85, (rand() - 0.5) * 0.7);
      blob.castShadow = true; tree.add(blob);
    }
    const s = 0.85 + rand() * 0.7;
    tree.scale.setScalar(s);
    tree.position.set(x, 0.15, z);
    scene.add(tree);
    colliders.push({ x, z, r: 0.7 * s });
  }
  // houses
  const houseSpots: [number, number, string][] = [
    [-24, -18, "#fda4af"], [26, -22, "#93c5fd"], [-30, 16, "#fcd34d"],
    [30, 20, "#c4b5fd"], [0, -38, "#6ee7b7"], [-8, 36, "#fca5a5"],
  ];
  for (const [x, z, wall] of houseSpots) {
    const house = new THREE.Group();
    const base = new THREE.Mesh(new THREE.BoxGeometry(7, 4, 6), mat(wall, 0.85));
    base.position.y = 2; base.castShadow = true; base.receiveShadow = true; house.add(base);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(5.6, 2.6, 4), mat("#b45309", 0.85));
    roof.position.y = 5.3; roof.rotation.y = Math.PI / 4; roof.castShadow = true; house.add(roof);
    const door = new THREE.Mesh(new THREE.BoxGeometry(1.3, 2.4, 0.15), mat("#78350f"));
    door.position.set(0, 1.2, 3.05); house.add(door);
    for (const sx of [-2, 2]) {
      const win = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.2, 0.12), mat("#bae6fd", 0.2));
      win.position.set(sx, 2.6, 3.05); house.add(win);
    }
    house.position.set(x, 0.15, z);
    house.rotation.y = rand() * Math.PI;
    scene.add(house);
    colliders.push({ x, z, r: 4.6 });
  }
  // crates & rocks
  for (let i = 0; i < 26; i++) {
    const a = rand() * Math.PI * 2;
    const r = 8 + rand() * 46;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (i % 2 === 0) {
      const crate = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.7, 1.7), mat("#d97706", 0.85));
      crate.position.set(x, 1, z); crate.rotation.y = rand() * Math.PI;
      crate.castShadow = true; crate.receiveShadow = true; scene.add(crate);
      colliders.push({ x, z, r: 1.3 });
    } else {
      const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(1.1 + rand() * 0.8), mat("#94a3b8", 0.95));
      rock.position.set(x, 0.7, z); rock.rotation.set(rand(), rand(), rand());
      rock.castShadow = true; scene.add(rock);
      colliders.push({ x, z, r: 1.4 });
    }
  }
  // clouds
  for (let i = 0; i < 14; i++) {
    const cloud = new THREE.Group();
    const cm = new THREE.MeshStandardMaterial({ color: new THREE.Color("#ffffff"), roughness: 1, transparent: true, opacity: 0.92 });
    for (let j = 0; j < 4; j++) {
      const puff = new THREE.Mesh(new THREE.SphereGeometry(2.4 + rand() * 2, 12, 10), cm);
      puff.position.set(j * 2.6 - 4, rand() * 0.8, (rand() - 0.5) * 2);
      puff.scale.y = 0.55;
      cloud.add(puff);
    }
    const a = rand() * Math.PI * 2;
    cloud.position.set(Math.cos(a) * (40 + rand() * 90), 30 + rand() * 14, Math.sin(a) * (40 + rand() * 90));
    scene.add(cloud);
  }
  // medkits
  const medkits: THREE.Group[] = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + 0.4;
    const r = 18 + (i % 3) * 14;
    const kit = new THREE.Group();
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.55, 0.9), mat("#ffffff", 0.5));
    kit.add(box);
    const cross1 = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.2, 0.95), mat("#ef4444", 0.5));
    cross1.position.y = 0.1; kit.add(cross1);
    const cross2 = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.6), mat("#ef4444", 0.5));
    cross2.position.y = 0.1; kit.add(cross2);
    kit.position.set(Math.cos(a) * r, 0.9, Math.sin(a) * r);
    kit.userData = { x: Math.cos(a) * r, z: Math.sin(a) * r, respawnAt: 0 };
    scene.add(kit);
    medkits.push(kit);
  }
  return { colliders, medkits };
}

export function Game({ code, guestId, roomRef, onExit }: {
  code: string;
  guestId: string;
  roomRef: React.RefObject<Room | null>;
  onExit: () => void;
}) {
  const mountRef = useRef<HTMLDivElement>(null);
  const minimapRef = useRef<HTMLCanvasElement>(null);
  const [hud, setHud] = useState({ hp: 100, alive: 6, kills: 0, ammo: 30, zone: ISLAND_R, elapsed: 0, dead: false, winner: null as string | null, iWon: false, hitMark: 0, reloading: false });
  const [soundOn, setSoundOn] = useState(true);
  const [showChat, setShowChat] = useState(false);
  const [recording, setRecording] = useState(false);
  const [micError, setMicError] = useState("");
  const [feed, setFeed] = useState<{ id: number; name: string; kind: string; text: string }[]>([]);
  const ctrl = useRef({ joyX: 0, joyY: 0, firing: false, jump: false, lookDX: 0, lookDY: 0, keys: new Set<string>() });
  const soundRef = useRef(true);
  soundRef.current = soundOn;
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const lastMsgId = useRef(0);
  const joyBaseRef = useRef<HTMLDivElement>(null);
  const joyKnobRef = useRef<HTMLDivElement>(null);

  // Chat / voice playback from room messages
  useEffect(() => {
    const t = setInterval(() => {
      const room = roomRef.current;
      if (!room) return;
      setFeed(room.messages.slice(-5).map((m) => ({ id: m.id, name: m.name, kind: m.kind, text: m.text })));
      for (const m of room.messages) {
        if (m.id <= lastMsgId.current) continue;
        lastMsgId.current = m.id;
        if (m.mine || !soundRef.current) continue;
        if (m.kind === "voice" && m.voiceUrl) {
          const audio = new Audio(m.voiceUrl);
          void audio.play().catch(() => {});
        } else if (m.kind === "chat") {
          try {
            const spoken = m.text.replace(/[^\p{L}\p{N} !?.,']/gu, "").trim();
            if (spoken && "speechSynthesis" in window) {
              const u = new SpeechSynthesisUtterance(spoken);
              u.rate = 1.05; u.pitch = 1.1;
              window.speechSynthesis.speak(u);
            }
          } catch { /* ignore */ }
        }
      }
    }, 700);
    return () => clearInterval(t);
  }, [roomRef]);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    const room0 = roomRef.current;
    if (!room0) return;
    const myKey = room0.myKey;
    const isHost = room0.isHost;
    const startedAt = room0.startedAt ?? Date.now();
    const me0 = room0.players.find((p) => p.key === myKey);

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    mount.appendChild(renderer.domElement);
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.display = "block";

    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#7dd3fc");
    scene.fog = new THREE.Fog(new THREE.Color("#bae6fd"), 90, 230);
    const camera = new THREE.PerspectiveCamera(58, 1, 0.1, 400);

    const sun = new THREE.DirectionalLight(new THREE.Color("#fff7e0"), 2.6);
    sun.position.set(50, 80, 30);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -75; sun.shadow.camera.right = 75;
    sun.shadow.camera.top = 75; sun.shadow.camera.bottom = -75;
    scene.add(sun);
    scene.add(new THREE.HemisphereLight(new THREE.Color("#bae6fd"), new THREE.Color("#4ade80"), 0.95));

    const { colliders, medkits } = buildIsland(scene);

    // Zone wall
    const zoneWall = new THREE.Mesh(
      new THREE.CylinderGeometry(1, 1, 26, 56, 1, true),
      new THREE.MeshBasicMaterial({ color: new THREE.Color("#38bdf8"), transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false }),
    );
    zoneWall.position.y = 13;
    scene.add(zoneWall);

    // Audio synth
    let audioCtx: AudioContext | null = null;
    const beep = (freq: number, dur: number, type: OscillatorType, vol: number, slide = 0) => {
      if (!soundRef.current) return;
      try {
        audioCtx ??= new AudioContext();
        if (audioCtx.state === "suspended") void audioCtx.resume();
        const o = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        o.type = type; o.frequency.value = freq;
        if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), audioCtx.currentTime + dur);
        g.gain.setValueAtTime(vol, audioCtx.currentTime);
        g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
        o.connect(g); g.connect(audioCtx.destination);
        o.start(); o.stop(audioCtx.currentTime + dur);
      } catch { /* ignore */ }
    };

    // Local player state
    const me = {
      x: me0?.x ?? 42, z: me0?.z ?? 0, y: 0, vy: 0,
      ry: me0?.ry ?? Math.PI, hp: 100, alive: true, kills: 0,
      ammo: 30, reloadUntil: 0, lastShot: 0, lastServerHp: 100, moving: false,
    };
    let camYaw = me.ry + Math.PI;
    let camPitch = 0.32;
    // Free Fire-style shoulder aim: the camera sits over the character's
    // right shoulder, so the character renders left of screen centre and
    // the centre crosshair has a clear view beside them. The offset scales
    // with aspect so the character lands at roughly the same screen spot
    // (about a quarter from the left) on portrait phones and landscape.
    const shoulderFor = (dist: number): number =>
      Math.min(3.0, Math.max(1.15, 0.52 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect * dist));
    const myRig = makeCharacter(me0?.color ?? "#fb4d6d", me0?.name ?? "You");
    scene.add(myRig.group);

    // Remote fighters (humans + bots as rendered)
    type Remote = { rig: CharRig; tx: number; tz: number; try_: number; hp: number; alive: boolean; name: string; color: string; isBot: boolean; lastSeenMs: number };
    const remotes = new Map<string, Remote>();
    const ensureRemote = (f: Fighter, isBot: boolean): Remote => {
      let r = remotes.get(f.key);
      if (!r) {
        const rig = makeCharacter(f.color, f.name);
        rig.group.position.set(f.x, 0.15, f.z);
        scene.add(rig.group);
        r = { rig, tx: f.x, tz: f.z, try_: f.ry, hp: f.hp, alive: f.alive, name: f.name, color: f.color, isBot, lastSeenMs: Date.now() };
        remotes.set(f.key, r);
      }
      return r;
    };

    // Host-simulated bots
    type BotSim = Fighter & { targetX: number; targetZ: number; nextThink: number; nextShot: number; strafeDir: number };
    const bots: BotSim[] = isHost ? room0.bots.map((b) => ({
      ...b, targetX: 0, targetZ: 0, nextThink: 0, nextShot: 2000 + Math.random() * 3000, strafeDir: Math.random() > 0.5 ? 1 : -1,
    })) : [];
    for (const b of bots) ensureRemote(b, true);

    const tracers: { line: THREE.Line; until: number }[] = [];
    const spawnTracer = (from: THREE.Vector3, to: THREE.Vector3, color: string) => {
      const geo = new THREE.BufferGeometry().setFromPoints([from, to]);
      const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: new THREE.Color(color), transparent: true, opacity: 0.95 }));
      scene.add(line);
      tracers.push({ line, until: performance.now() + 90 });
    };

    let finished = false;
    let finishSent = false;
    let hitMarkAt = 0;
    let lastSync = 0;
    let lastHud = 0;
    let zoneTick = 0;
    const clock = new THREE.Clock();
    let raf = 0;
    let disposed = false;

    const resize = () => {
      const w = mount.clientWidth || 390;
      const h = mount.clientHeight || 700;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(mount);

    const collide = (x: number, z: number): [number, number] => {
      let nx = x, nz = z;
      const d = Math.hypot(nx, nz);
      if (d > ISLAND_R) { nx = (nx / d) * ISLAND_R; nz = (nz / d) * ISLAND_R; }
      for (const c of colliders) {
        const dx = nx - c.x, dz = nz - c.z;
        const dist = Math.hypot(dx, dz);
        const min = c.r + 0.55;
        if (dist > 0.001 && dist < min) {
          nx = c.x + (dx / dist) * min;
          nz = c.z + (dz / dist) * min;
        }
      }
      return [nx, nz];
    };

    const allFighters = (): Fighter[] => {
      const room = roomRef.current;
      const list: Fighter[] = [{ key: myKey, name: me0?.name ?? "You", color: me0?.color ?? "#fb4d6d", x: me.x, z: me.z, ry: me.ry, hp: me.hp, alive: me.alive, kills: me.kills }];
      if (room) {
        for (const p of room.players) if (p.key !== myKey) list.push(p);
      }
      if (isHost) for (const b of bots) list.push(b);
      else if (room) for (const b of room.bots) list.push(b);
      return list;
    };

    const shoot = (now: number) => {
      if (!me.alive || finished) return;
      if (now < me.reloadUntil) return;
      if (me.ammo <= 0) { me.reloadUntil = now + 1200; me.ammo = 30; beep(500, 0.12, "square", 0.05); return; }
      if (now - me.lastShot < 190) return;
      // Aim where the crosshair points: face the camera's forward direction
      // (the crosshair sits beside the character, over the right shoulder),
      // not wherever the character happened to be running.
      me.ry = Math.atan2(-Math.sin(camYaw), -Math.cos(camYaw));
      me.lastShot = now;
      me.ammo -= 1;
      if (me.ammo <= 0) { me.reloadUntil = now + 1200; me.ammo = 30; }
      beep(880, 0.09, "square", 0.07, -620);
      // Aim assist: nearest alive enemy within 30 and roughly in front
      const fighters = allFighters().filter((f) => f.key !== myKey && f.alive);
      let best: Fighter | null = null;
      let bestScore = Infinity;
      for (const f of fighters) {
        const dx = f.x - me.x, dz = f.z - me.z;
        const dist = Math.hypot(dx, dz);
        if (dist > 32) continue;
        const ang = Math.atan2(dx, dz);
        let diff = Math.abs(((ang - me.ry) % (Math.PI * 2) + Math.PI * 3) % (Math.PI * 2) - Math.PI);
        if (dist > 6 && diff > 0.85) continue;
        const score = dist + diff * 14;
        if (score < bestScore) { bestScore = score; best = f; }
      }
      // Tracer starts at the gun tip (local 0.52, 1.37, 1.25 rotated by ry),
      // ahead of the body, so shots never pass through the character.
      const from = new THREE.Vector3(
        me.x + Math.cos(me.ry) * 0.52 + Math.sin(me.ry) * 1.25,
        1.52 + me.y,
        me.z - Math.sin(me.ry) * 0.52 + Math.cos(me.ry) * 1.25,
      );
      if (best) {
        me.ry = Math.atan2(best.x - me.x, best.z - me.z);
        const dist = Math.hypot(best.x - me.x, best.z - me.z);
        const hitChance = dist < 14 ? 0.92 : dist < 24 ? 0.72 : 0.5;
        const hit = Math.random() < hitChance;
        const to = new THREE.Vector3(best.x + (hit ? 0 : (Math.random() - 0.5) * 2.4), 1.4, best.z + (hit ? 0 : (Math.random() - 0.5) * 2.4));
        spawnTracer(from, to, "#fde047");
        if (hit) {
          const damage = 11 + Math.floor(Math.random() * 9);
          hitMarkAt = now;
          beep(1400, 0.06, "sine", 0.06);
          const target = best;
          if (isHost && target.key.startsWith("bot:")) {
            const bot = bots.find((b) => b.key === target.key);
            if (bot && bot.alive) {
              bot.hp = Math.max(0, bot.hp - damage);
              if (bot.hp <= 0) {
                bot.alive = false;
                me.kills += 1;
                beep(660, 0.15, "triangle", 0.09); setTimeout(() => beep(990, 0.2, "triangle", 0.09), 110);
                void api.reportHit({ guestId, code, targetKey: target.key, damage: 60 }).catch(() => {});
              }
            }
          } else {
            void api.reportHit({ guestId, code, targetKey: target.key, damage })
              .then((r) => { if (r.killed) { me.kills += 1; beep(990, 0.2, "triangle", 0.09); } })
              .catch(() => {});
          }
        }
      } else {
        // No target: the shot converges on the crosshair ray — the line
        // through the shoulder-offset look point, beside the character.
        const shoulder = shoulderFor(10.5);
        const to = new THREE.Vector3(
          me.x + Math.cos(camYaw) * shoulder - Math.sin(camYaw) * 26,
          1.5,
          me.z - Math.sin(camYaw) * shoulder - Math.cos(camYaw) * 26,
        );
        spawnTracer(from, to, "#fde047");
      }
    };

    const botThink = (bot: BotSim, now: number, dt: number, zoneR: number) => {
      if (!bot.alive) return;
      const fighters = allFighters().filter((f) => f.key !== bot.key && f.alive);
      let nearest: Fighter | null = null;
      let nd = Infinity;
      for (const f of fighters) {
        const d = Math.hypot(f.x - bot.x, f.z - bot.z);
        if (d < nd) { nd = d; nearest = f; }
      }
      if (now > bot.nextThink) {
        bot.nextThink = now + 1400 + Math.random() * 1600;
        bot.strafeDir = Math.random() > 0.5 ? 1 : -1;
        const a = Math.random() * Math.PI * 2;
        const rr = Math.random() * Math.max(4, zoneR - 6);
        bot.targetX = Math.cos(a) * rr;
        bot.targetZ = Math.sin(a) * rr;
      }
      const distCenter = Math.hypot(bot.x, bot.z);
      let mx = 0, mz = 0;
      const speed = 5.6;
      if (distCenter > zoneR - 3) {
        mx = -bot.x / (distCenter || 1); mz = -bot.z / (distCenter || 1);
      } else if (nearest && nd < 26) {
        const dx = nearest.x - bot.x, dz = nearest.z - bot.z;
        const d = Math.hypot(dx, dz) || 1;
        const want = nd > 15 ? 1 : nd < 8 ? -0.7 : 0;
        mx = (dx / d) * want + (-dz / d) * bot.strafeDir * 0.75;
        mz = (dz / d) * want + (dx / d) * bot.strafeDir * 0.75;
        bot.ry = Math.atan2(dx, dz);
      } else {
        const dx = bot.targetX - bot.x, dz = bot.targetZ - bot.z;
        const d = Math.hypot(dx, dz);
        if (d > 1.5) { mx = dx / d; mz = dz / d; bot.ry = Math.atan2(dx, dz); }
      }
      const ml = Math.hypot(mx, mz);
      if (ml > 0.01) {
        const [nx, nz] = collide(bot.x + (mx / ml) * speed * dt, bot.z + (mz / ml) * speed * dt);
        bot.x = nx; bot.z = nz;
      }
      // Bot shooting
      if (nearest && nd < 25 && now > bot.nextShot && !finished) {
        bot.nextShot = now + 650 + Math.random() * 800;
        const from = new THREE.Vector3(bot.x + Math.sin(bot.ry) * 0.8, 1.65, bot.z + Math.cos(bot.ry) * 0.8);
        const hitChance = nd < 12 ? 0.42 : nd < 19 ? 0.3 : 0.18;
        const hit = Math.random() < hitChance;
        const to = new THREE.Vector3(nearest.x + (hit ? 0 : (Math.random() - 0.5) * 3), 1.4, nearest.z + (hit ? 0 : (Math.random() - 0.5) * 3));
        spawnTracer(from, to, "#fca5a5");
        if (Math.hypot(bot.x - me.x, bot.z - me.z) < 34) beep(620, 0.07, "square", 0.03, -380);
        if (hit) {
          const damage = 6 + Math.floor(Math.random() * 8);
          const target = nearest;
          if (target.key === myKey) {
            me.hp = Math.max(0, me.hp - damage);
            beep(180, 0.12, "sawtooth", 0.06);
            if (me.hp <= 0 && me.alive) { me.alive = false; bot.kills += 1; }
          } else if (target.key.startsWith("bot:")) {
            const tb = bots.find((b) => b.key === target.key);
            if (tb && tb.alive) {
              tb.hp = Math.max(0, tb.hp - damage);
              if (tb.hp <= 0) { tb.alive = false; bot.kills += 1; }
            }
          } else {
            void api.reportHit({ guestId, code, targetKey: target.key, damage, viaBotKey: bot.key }).catch(() => {});
          }
        }
      }
      // Zone damage for bots
      if (distCenter > zoneR && now - zoneTick > 0) {
        bot.hp = Math.max(0, bot.hp - dt * 3.2);
        if (bot.hp <= 0) bot.alive = false;
      }
    };

    const animateRig = (rig: CharRig, moving: boolean, dt: number, alive: boolean, hp: number) => {
      if (rig.lastHp !== Math.round(hp) || rig.lastAlive !== alive) {
        rig.lastHp = Math.round(hp); rig.lastAlive = alive;
        rig.redraw(Math.round(hp), alive);
      }
      if (!alive) {
        rig.body.rotation.x = Math.min(Math.PI / 2, rig.body.rotation.x + dt * 5);
        rig.body.position.y = Math.max(-0.55, rig.body.position.y - dt * 2);
        return;
      }
      rig.body.rotation.x = 0;
      if (moving) {
        rig.walkPhase += dt * 11;
        rig.legL.rotation.x = Math.sin(rig.walkPhase) * 0.75;
        rig.legR.rotation.x = -Math.sin(rig.walkPhase) * 0.75;
        rig.body.position.y = Math.abs(Math.sin(rig.walkPhase)) * 0.09;
      } else {
        rig.legL.rotation.x *= 0.85; rig.legR.rotation.x *= 0.85;
        rig.body.position.y = Math.sin(performance.now() / 600 + rig.walkPhase) * 0.03;
      }
    };

    const frame = () => {
      if (disposed) return;
      raf = requestAnimationFrame(frame);
      try {
        const dt = Math.min(clock.getDelta(), 0.05);
        const now = performance.now();
        const elapsed = Math.max(0, (Date.now() - startedAt) / 1000);
        const zoneR = zoneRadius(elapsed);
        zoneWall.scale.set(zoneR, 1, zoneR);
        zoneWall.visible = zoneR < ISLAND_R - 0.5;

        const room = roomRef.current;
        if (room?.status === "finished" && !finished) {
          finished = true;
          const iWon = room.winnerName === (me0?.name ?? "");
          if (iWon) { beep(784, 0.18, "triangle", 0.1); setTimeout(() => beep(1046, 0.3, "triangle", 0.1), 160); }
          setHud((h) => ({ ...h, winner: room.winnerName, iWon }));
        }

        // Reconcile my hp with server (hits from other humans)
        const serverMe = room?.players.find((p) => p.key === myKey);
        if (serverMe) {
          if (serverMe.hp < me.lastServerHp) {
            me.hp = Math.max(0, me.hp - (me.lastServerHp - serverMe.hp));
            beep(180, 0.12, "sawtooth", 0.06);
          }
          me.lastServerHp = serverMe.hp;
          if (serverMe.kills > me.kills) me.kills = serverMe.kills;
          if (!serverMe.alive && me.alive && serverMe.hp <= 0) { me.alive = false; me.hp = 0; }
        }
        if (me.hp <= 0 && me.alive) me.alive = false;

        // Input
        const c = ctrl.current;
        camYaw -= c.lookDX * 0.0052;
        camPitch = Math.max(0.05, Math.min(1.05, camPitch + c.lookDY * 0.004));
        c.lookDX = 0; c.lookDY = 0;
        let ix = c.joyX, iz = c.joyY;
        if (c.keys.has("w") || c.keys.has("arrowup")) iz -= 1;
        if (c.keys.has("s") || c.keys.has("arrowdown")) iz += 1;
        if (c.keys.has("a") || c.keys.has("arrowleft")) ix -= 1;
        if (c.keys.has("d") || c.keys.has("arrowright")) ix += 1;
        const il = Math.hypot(ix, iz);
        me.moving = il > 0.12 && me.alive && !finished;
        if (me.moving) {
          const nx = ix / Math.max(1, il), nz = iz / Math.max(1, il);
          // Camera-relative movement: forward is away from camera
          const fwdX = -Math.sin(camYaw), fwdZ = -Math.cos(camYaw);
          const rightX = -fwdZ, rightZ = fwdX;
          const mx = fwdX * -nz + rightX * nx;
          const mz = fwdZ * -nz + rightZ * nx;
          const speed = 8.4;
          const [px, pz] = collide(me.x + mx * speed * dt, me.z + mz * speed * dt);
          me.x = px; me.z = pz;
          me.ry = Math.atan2(mx, mz);
        }
        if (c.jump && me.y <= 0.01 && me.alive) { me.vy = 7.2; c.jump = false; beep(420, 0.08, "sine", 0.04, 240); }
        if (me.y > 0 || me.vy > 0) {
          me.y += me.vy * dt;
          me.vy -= 19 * dt;
          if (me.y < 0) { me.y = 0; me.vy = 0; }
        }
        if (c.firing) shoot(now);

        // Zone damage to me
        if (me.alive && Math.hypot(me.x, me.z) > zoneR) {
          me.hp = Math.max(0, me.hp - dt * 3.2);
          if (me.hp <= 0) me.alive = false;
        }
        zoneTick = now;

        // Medkits
        for (const kit of medkits) {
          const u = kit.userData as { x: number; z: number; respawnAt: number };
          kit.rotation.y += dt * 2;
          kit.position.y = 0.9 + Math.sin(now / 380 + u.x) * 0.16;
          kit.visible = now > u.respawnAt;
          if (kit.visible && me.alive && me.hp < 100 && Math.hypot(me.x - u.x, me.z - u.z) < 1.7) {
            me.hp = Math.min(100, me.hp + 45);
            u.respawnAt = now + 20000;
            kit.visible = false;
            beep(880, 0.12, "sine", 0.07, 320);
          }
        }

        // Bots (host)
        if (isHost) for (const bot of bots) botThink(bot, now, dt, zoneR);

        // Sync remotes from room / bots
        const fighters = allFighters();
        for (const f of fighters) {
          if (f.key === myKey) continue;
          const r = ensureRemote(f, f.key.startsWith("bot:"));
          r.tx = f.x; r.tz = f.z; r.try_ = f.ry; r.hp = f.hp; r.alive = f.alive;
          const p = room?.players.find((x) => x.key === f.key);
          if (p) r.lastSeenMs = p.lastSeenMs;
        }
        for (const [key, r] of remotes) {
          const g = r.rig.group;
          const dx = r.tx - g.position.x, dz = r.tz - g.position.z;
          const dist = Math.hypot(dx, dz);
          const step = Math.min(dist, dt * 11);
          if (dist > 0.02) {
            g.position.x += (dx / dist) * step;
            g.position.z += (dz / dist) * step;
          }
          g.position.y = 0.15;
          let dy = r.try_ - g.rotation.y;
          dy = ((dy % (Math.PI * 2)) + Math.PI * 3) % (Math.PI * 2) - Math.PI;
          g.rotation.y += dy * Math.min(1, dt * 10);
          animateRig(r.rig, dist > 0.25 && r.alive, dt, r.alive, r.hp);
          void key;
        }

        // My rig + camera
        myRig.group.position.set(me.x, 0.15 + me.y, me.z);
        myRig.group.rotation.y = me.ry;
        animateRig(myRig, me.moving, dt, me.alive, me.hp);
        const camDist = me.alive ? 10.5 : 15;
        // Shoulder offset: shift both the camera and its look target to the
        // character's right by the same amount, so the view direction stays
        // parallel to the aim direction while the character sits left of
        // centre and the crosshair (screen centre) clears their body.
        const shoulder = shoulderFor(camDist);
        const camRightX = Math.cos(camYaw);
        const camRightZ = -Math.sin(camYaw);
        const cx = me.x + camRightX * shoulder + Math.sin(camYaw) * Math.cos(camPitch) * camDist;
        const cz = me.z + camRightZ * shoulder + Math.cos(camYaw) * Math.cos(camPitch) * camDist;
        const cy = 1.8 + Math.sin(camPitch) * camDist;
        camera.position.lerp(new THREE.Vector3(cx, cy, cz), Math.min(1, dt * 9));
        camera.lookAt(me.x + camRightX * shoulder, 1.7 + me.y, me.z + camRightZ * shoulder);

        // Tracers cleanup
        for (let i = tracers.length - 1; i >= 0; i--) {
          const t = tracers[i];
          if (t && now > t.until) {
            scene.remove(t.line);
            t.line.geometry.dispose();
            tracers.splice(i, 1);
          }
        }

        // Win check
        const aliveFighters = fighters.filter((f) => {
          if (!f.alive) return false;
          if (f.key !== myKey && !f.key.startsWith("bot:")) {
            const p = room?.players.find((x) => x.key === f.key);
            if (p && Date.now() - p.lastSeenMs > 25000) return false;
          }
          return true;
        });
        if (!finished && !finishSent && elapsed > 4 && aliveFighters.length <= 1) {
          const winner = aliveFighters[0];
          if (winner) {
            finishSent = true;
            void api.finishMatch({ guestId, code, winnerKey: winner.key, winnerName: winner.name }).catch(() => { finishSent = false; });
          }
        }

        // Server sync ~2x/sec
        if (now - lastSync > 480) {
          lastSync = now;
          void api.syncState({
            guestId, code, x: me.x, z: me.z, ry: me.ry,
            hp: Math.round(me.hp), alive: me.alive,
            bots: isHost ? bots.map((b) => ({ key: b.key, name: b.name, color: b.color, x: b.x, z: b.z, ry: b.ry, hp: Math.round(b.hp), alive: b.alive, kills: b.kills })) : undefined,
          }).catch(() => {});
        }

        // HUD ~5x/sec + minimap
        if (now - lastHud > 200) {
          lastHud = now;
          setHud((h) => ({
            ...h,
            hp: Math.round(me.hp), alive: aliveFighters.length, kills: me.kills,
            ammo: me.ammo, zone: Math.round(zoneR), elapsed: Math.floor(elapsed),
            dead: !me.alive, hitMark: hitMarkAt, reloading: now < me.reloadUntil,
          }));
          const mm = minimapRef.current;
          const g = mm?.getContext("2d");
          if (mm && g) {
            const S = mm.width;
            g.clearRect(0, 0, S, S);
            g.fillStyle = "rgba(8,30,60,0.75)";
            g.beginPath(); g.arc(S / 2, S / 2, S / 2, 0, Math.PI * 2); g.fill();
            g.fillStyle = "#22c55e";
            g.beginPath(); g.arc(S / 2, S / 2, (ISLAND_R / 68) * (S / 2), 0, Math.PI * 2); g.fill();
            g.strokeStyle = "#38bdf8"; g.lineWidth = 2;
            g.beginPath(); g.arc(S / 2, S / 2, (zoneR / 68) * (S / 2), 0, Math.PI * 2); g.stroke();
            for (const f of fighters) {
              if (!f.alive) continue;
              const px = S / 2 + (f.x / 68) * (S / 2);
              const py = S / 2 + (f.z / 68) * (S / 2);
              g.fillStyle = f.key === myKey ? "#ffffff" : "#fb4d6d";
              g.beginPath(); g.arc(px, py, f.key === myKey ? 4 : 3, 0, Math.PI * 2); g.fill();
              if (f.key === myKey) { g.strokeStyle = "#0b1e3a"; g.lineWidth = 1.5; g.stroke(); }
            }
          }
        }

        renderer.render(scene, camera);
      } catch {
        // Keep the loop alive through transient errors.
      }
    };
    frame();

    const onKey = (down: boolean) => (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (down) ctrl.current.keys.add(k); else ctrl.current.keys.delete(k);
      if (down && k === " ") { ctrl.current.jump = true; e.preventDefault(); }
      if (k === "f") ctrl.current.firing = down;
    };
    const kd = onKey(true), ku = onKey(false);
    window.addEventListener("keydown", kd);
    window.addEventListener("keyup", ku);

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener("keydown", kd);
      window.removeEventListener("keyup", ku);
      renderer.dispose();
      mount.removeChild(renderer.domElement);
    };
    // Engine mounts once per match.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, guestId]);

  // Joystick + look handlers
  const joyPointer = useRef<number | null>(null);
  const lookPointer = useRef<{ id: number; x: number; y: number } | null>(null);

  const onJoy = (e: React.PointerEvent) => {
    const base = joyBaseRef.current;
    if (!base) return;
    if (e.type === "pointerdown") {
      joyPointer.current = e.pointerId;
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
    }
    if (joyPointer.current !== e.pointerId) return;
    if (e.type === "pointerup" || e.type === "pointercancel") {
      joyPointer.current = null;
      ctrl.current.joyX = 0; ctrl.current.joyY = 0;
      if (joyKnobRef.current) joyKnobRef.current.style.transform = "translate(-50%,-50%)";
      return;
    }
    const rect = base.getBoundingClientRect();
    let dx = e.clientX - (rect.left + rect.width / 2);
    let dy = e.clientY - (rect.top + rect.height / 2);
    const max = rect.width / 2 - 8;
    const d = Math.hypot(dx, dy);
    if (d > max) { dx = (dx / d) * max; dy = (dy / d) * max; }
    ctrl.current.joyX = dx / max;
    ctrl.current.joyY = dy / max;
    if (joyKnobRef.current) joyKnobRef.current.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
  };

  const onLook = (e: React.PointerEvent) => {
    if (e.type === "pointerdown") {
      lookPointer.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } else if (e.type === "pointermove" && lookPointer.current?.id === e.pointerId) {
      ctrl.current.lookDX += e.clientX - lookPointer.current.x;
      ctrl.current.lookDY += e.clientY - lookPointer.current.y;
      lookPointer.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
    } else if (e.type === "pointerup" || e.type === "pointercancel") {
      lookPointer.current = null;
    }
  };

  const startVoice = async () => {
    setMicError("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      chunksRef.current = [];
      rec.ondataavailable = (ev) => { if (ev.data.size) chunksRef.current.push(ev.data); };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: rec.mimeType || "audio/webm" });
        if (blob.size < 400) return;
        const reader = new FileReader();
        reader.onload = () => {
          const result = String(reader.result ?? "");
          const base64 = result.split(",")[1] ?? "";
          if (base64) void api.sendVoice({ guestId, code, dataBase64: base64, mimeType: blob.type }).catch(() => {});
        };
        reader.readAsDataURL(blob);
      };
      recorderRef.current = rec;
      rec.start();
      setRecording(true);
      setTimeout(() => { if (rec.state === "recording") { rec.stop(); setRecording(false); } }, 7000);
    } catch {
      setMicError("Mic එකට permission නෑ — quick chat use කරන්න 💬");
    }
  };
  const stopVoice = () => {
    const rec = recorderRef.current;
    if (rec && rec.state === "recording") rec.stop();
    setRecording(false);
  };

  const sendQuick = (text: string) => {
    setShowChat(false);
    void api.sendChat({ guestId, code, text }).catch(() => {});
  };

  const mm = Math.floor(hud.elapsed / 60);
  const ss = String(hud.elapsed % 60).padStart(2, "0");
  const showHit = performance.now() - hud.hitMark < 350 && hud.hitMark > 0;

  return (
    <div className="no-select fixed inset-0 overflow-hidden bg-[#7dd3fc] game-font">
      <div ref={mountRef} className="absolute inset-0" />
      {/* look-drag layer (right 55%) */}
      <div
        className="absolute right-0 top-0 h-full w-[55%]"
        style={{ touchAction: "none" }}
        onPointerDown={onLook} onPointerMove={onLook} onPointerUp={onLook} onPointerCancel={onLook}
        aria-label="Drag to look around"
        role="application"
      />

      {/* Top HUD */}
      <div className="absolute left-0 right-0 top-0 flex items-start justify-between gap-2 p-3 pt-safe pointer-events-none">
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-2 rounded-full bg-[#0b1e3a]/80 px-3 py-1 text-sm font-bold text-white">
            <Users size={15} /> {hud.alive} alive
            <span className="text-[#facc15]">💥 {hud.kills}</span>
            <span className="text-[#a8c3e8]">{mm}:{ss}</span>
          </div>
          <div className="rounded-full bg-[#0b1e3a]/80 px-3 py-1 text-xs font-bold text-[#7dd3fc]">
            Zone: {hud.zone}m {hud.zone < ISLAND_R ? "· හැකිලෙනවා!" : ""}
          </div>
          <div className="mt-1 flex max-w-[240px] flex-col gap-1">
            {feed.map((m) => (
              <div key={m.id} className="rounded-lg bg-black/45 px-2 py-0.5 text-[11px] font-semibold text-white">
                {m.kind === "system" ? m.text : m.kind === "voice" ? `🎤 ${m.name} voice එකක් එව්වා` : `${m.name}: ${m.text}`}
              </div>
            ))}
            {micError && <div className="rounded-lg bg-[#fb4d6d]/85 px-2 py-0.5 text-[11px] font-bold text-white">{micError}</div>}
          </div>
        </div>
        <div className="flex flex-col items-end gap-2 pointer-events-auto">
          <canvas ref={minimapRef} width={104} height={104} className="rounded-full border-2 border-white/50" aria-label="Minimap" />
          <div className="flex gap-2">
            <button type="button" aria-label={soundOn ? "Mute sound" : "Unmute sound"} onClick={() => setSoundOn((s) => !s)}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-[#0b1e3a]/80 text-white">
              {soundOn ? <Volume2 size={18} /> : <VolumeX size={18} />}
            </button>
            <button type="button" aria-label="Leave match" onClick={onExit}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-[#0b1e3a]/80 text-white">
              <X size={18} />
            </button>
          </div>
        </div>
      </div>

      {/* Crosshair + hit marker — screen centre, beside the character
          (the shoulder camera keeps the character left of centre) */}
      {!hud.dead && !hud.winner && (
        <div className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-white drop-shadow-[0_1px_2px_rgba(6,20,40,0.9)]">
          <Crosshair size={30} strokeWidth={2.4} />
          {showHit && <div className="absolute inset-0 flex items-center justify-center text-xl font-black text-[#facc15]">✕</div>}
        </div>
      )}

      {/* HP bar — above the joystick, clear of the right-hand buttons.
          Ammo lives in a pill directly above the FIRE button (below). */}
      <div className="absolute bottom-[10.75rem] left-5 w-32 rounded-2xl bg-[#0b1e3a]/70 px-2.5 py-1.5 pointer-events-none">
        <div className="flex items-center gap-1.5 text-white">
          <Heart size={16} className="text-[#fb4d6d]" fill="#fb4d6d" />
          <span className="text-sm font-black">{hud.hp}</span>
          <span className="text-[11px] font-bold text-white/80">HP</span>
        </div>
        <div className="mt-1 h-3 overflow-hidden rounded-full border border-white/60 bg-black/50">
          <div className={`h-full rounded-full transition-all duration-200 ${hud.hp > 35 ? "bg-[#4ade80]" : "bg-[#fb4d6d]"}`} style={{ width: `${hud.hp}%` }} />
        </div>
      </div>

      {/* Joystick */}
      <div
        ref={joyBaseRef}
        className="absolute bottom-8 left-5 h-32 w-32 rounded-full border-2 border-white/40 bg-white/15 pb-safe"
        style={{ touchAction: "none" }}
        onPointerDown={onJoy} onPointerMove={onJoy} onPointerUp={onJoy} onPointerCancel={onJoy}
        aria-label="Move joystick"
        role="application"
      >
        <div ref={joyKnobRef} className="absolute left-1/2 top-1/2 h-14 w-14 rounded-full bg-white/85 shadow-lg" style={{ transform: "translate(-50%,-50%)" }} />
      </div>

      {/* Right controls */}
      <div className="absolute bottom-8 right-5 flex items-end gap-3 pb-safe">
        <div className="flex flex-col gap-3">
          <button type="button" aria-label="Quick chat" onClick={() => setShowChat((s) => !s)}
            className="flex h-12 w-12 items-center justify-center rounded-full bg-[#0b1e3a]/85 text-white shadow-lg active:scale-95">
            <MessageCircle size={22} />
          </button>
          <button type="button" aria-label="Hold to talk (voice chat)"
            onPointerDown={(e) => { e.preventDefault(); void startVoice(); }}
            onPointerUp={stopVoice} onPointerLeave={stopVoice} onPointerCancel={stopVoice}
            className={`flex h-12 w-12 items-center justify-center rounded-full text-white shadow-lg active:scale-95 ${recording ? "bg-[#fb4d6d] animate-pulse" : "bg-[#0b1e3a]/85"}`}>
            <Mic size={22} />
          </button>
          <button type="button" aria-label="Jump"
            onPointerDown={(e) => { e.preventDefault(); ctrl.current.jump = true; }}
            className="flex h-12 w-12 items-center justify-center rounded-full bg-[#0b1e3a]/85 text-white shadow-lg active:scale-95">
            <ArrowUp size={24} />
          </button>
        </div>
        <div className="flex flex-col items-center gap-2">
          {/* Ammo counter — directly above FIRE, never behind the buttons */}
          <div
            className={`flex w-24 items-center justify-center whitespace-nowrap rounded-full bg-[#0b1e3a]/85 px-2 py-1 font-black text-[#facc15] shadow-lg pointer-events-none ${hud.reloading ? "text-[11px]" : "text-sm"}`}
            aria-label={hud.reloading ? "Reloading" : `Ammo ${hud.ammo}`}
          >
            <span>{hud.reloading ? "RELOADING…" : `AMMO ${hud.ammo}`}</span>
          </div>
          <button type="button" aria-label="Fire"
            onPointerDown={(e) => { e.preventDefault(); ctrl.current.firing = true; }}
            onPointerUp={() => { ctrl.current.firing = false; }}
            onPointerLeave={() => { ctrl.current.firing = false; }}
            onPointerCancel={() => { ctrl.current.firing = false; }}
            className="flex h-24 w-24 flex-col items-center justify-center gap-0.5 rounded-full border-4 border-white/80 bg-[#fb4d6d] text-white shadow-2xl active:scale-95"
            style={{ touchAction: "none" }}>
            <GunIcon className="pointer-events-none w-14 drop-shadow" />
            <span className="pointer-events-none text-lg font-black leading-none tracking-[0.2em] drop-shadow">FIRE</span>
          </button>
        </div>
      </div>

      {/* Quick chat panel */}
      {showChat && (
        <div className="pop-in absolute bottom-44 right-5 flex w-52 flex-col gap-1.5 rounded-2xl bg-[#0b1e3a]/95 p-2 shadow-2xl">
          {QUICK_CHAT.map((q) => (
            <button key={q} type="button" onClick={() => sendQuick(q)}
              className="rounded-xl bg-white/10 px-3 py-2 text-left text-sm font-bold text-white active:bg-white/25">
              {q}
            </button>
          ))}
        </div>
      )}

      {/* Dead overlay */}
      {hud.dead && !hud.winner && (
        <div className="absolute left-1/2 top-[22%] -translate-x-1/2 rounded-3xl bg-[#0b1e3a]/90 px-6 py-4 text-center shadow-2xl pop-in pointer-events-none">
          <div className="text-3xl">💀</div>
          <div className="text-lg font-black text-white">Eliminate වුණා!</div>
          <div className="text-sm font-semibold text-[#a8c3e8]">ඉතුරු අය fight කරනවා බලන්න, නැත්නම් leave වෙන්න.</div>
        </div>
      )}

      {/* Winner overlay */}
      {hud.winner && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/45 p-5">
          <div className="pop-in w-full max-w-sm rounded-3xl bg-[#0b1e3a] p-6 text-center shadow-2xl">
            <Trophy size={52} className="mx-auto text-[#facc15]" />
            <div className="mt-2 text-3xl font-black text-white">{hud.iWon ? "BOOYAH! 🏆" : "Match ඉවරයි"}</div>
            <div className="mt-1 text-base font-bold text-[#a8c3e8]">Winner: {hud.winner}</div>
            <div className="mt-3 flex justify-center gap-4 text-sm font-bold text-white">
              <span>💥 Kills: {hud.kills}</span>
              <span>⏱ {mm}:{ss}</span>
              <span className="text-[#facc15]">⭐ +{20 + hud.kills * 10 + (hud.iWon ? 50 : 0)} XP</span>
            </div>
            <button type="button" onClick={onExit}
              className="mt-5 w-full rounded-2xl bg-[#fb4d6d] py-3 text-lg font-black text-white active:scale-[0.98]">
              Lobby එකට යන්න
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
