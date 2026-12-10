// Generates weathered hero Japanese urban street props using Meshy 7.5 (ai_model: "latest")
// preview -> refine (PBR) -> downloads GLBs to walk-street/meshy/<name>.glb and prints exact bounds.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const outDir = join(root, "meshy");
mkdirSync(outDir, { recursive: true });

// Load MESHY_API_KEY from ~/code/.env (never log the key)
const envText = readFileSync(join(homedir(), "code/.env"), "utf8");
const keyMatch = envText.match(/^MESHY_API_KEY=(.+)$/m);
if (!keyMatch) throw new Error("MESHY_API_KEY not found in ~/code/.env");
const API_KEY = keyMatch[1].trim().replace(/^["']|["']$/g, "");

const BASE = "https://api.meshy.ai/openapi/v2/text-to-3d";
const HEADERS = {
  Authorization: `Bearer ${API_KEY}`,
  "Content-Type": "application/json",
};

interface PropSpec {
  id: string;
  prompt: string;
  texturePrompt: string;
  polycount: number;
}

const PROPS: PropSpec[] = [
  {
    id: "postbox_jp",
    prompt:
      "Authentic Japanese street red metal pillar postbox on a square bolted cast-iron base flange, rectangular upper box with dual mail slots, small pickup schedule plaque, slightly weathered enamel, realistic street furniture, clean watertight game asset, standing upright on Y=0",
    texturePrompt:
      "Weathered glossy red Japanese postbox enamel with subtle chipped paint at edges, light rain streaks, dark bolted cast-iron pedestal base with faint rust around bolts, crisp white T-mark postal symbol, realistic PBR roughness and metallic",
    polycount: 20000,
  },
  {
    id: "scooter_cub",
    prompt:
      "Classic Japanese retro delivery moped scooter Honda Super Cub style parked upright on center stand, cream leg shield, muted olive green metal body, round headlight, chrome exhaust pipe, black rubber tires, rear steel cargo rack, realistic detailed urban vehicle, standing upright on Y=0",
    texturePrompt:
      "Realistic lived-in vintage Japanese scooter, slightly dusty matte olive metal fenders, warm ivory plastic leg shield with faint road grime near bottom, brushed chrome muffler with heat patina, dark rubber treaded tires, worn leather seat, photorealistic PBR",
    polycount: 30000,
  },
  {
    id: "bicycle_jp",
    prompt:
      "Authentic Japanese city commuter bicycle mamachari standing upright on rear double-leg kickstand, steel step-through frame, front dark wire basket, full curved fenders, chain guard, brown leather saddle, handlebars with bell, realistic detailed street prop, standing on Y=0",
    texturePrompt:
      "Weathered dark navy blue painted steel bicycle frame with subtle scratches, brushed stainless steel spokes and handlebars, dark wire basket with slight wear, worn brown leather saddle and grips, dusty black rubber tires, photorealistic PBR",
    polycount: 25000,
  },
];

async function api(path: string, init?: RequestInit) {
  const res = await fetch(`${BASE}${path}`, { ...init, headers: HEADERS });
  const text = await res.text();
  if (!res.ok) throw new Error(`Meshy API ${res.status} on ${path}: ${text.slice(0, 400)}`);
  return JSON.parse(text);
}

async function poll(taskId: string, label: string) {
  while (true) {
    const t = await api(`/${taskId}`, { method: "GET" });
    if (t.status === "SUCCEEDED") return t;
    if (t.status === "FAILED" || t.status === "CANCELED") {
      throw new Error(`${label} failed: ${JSON.stringify(t.task_error ?? t)}`);
    }
    console.log(`[meshy] ${label}: ${t.status} ${t.progress ?? 0}%`);
    await new Promise((r) => setTimeout(r, 8000));
  }
}

async function generateProp(spec: PropSpec) {
  const glbPath = join(outDir, `${spec.id}.glb`);
  if (existsSync(glbPath)) {
    console.log(`[meshy] ${spec.id}: already exists (${glbPath})`);
    return;
  }

  console.log(`[meshy] ${spec.id}: starting preview (ai_model=latest)...`);
  let preview: { result: string };
  try {
    preview = await api("", {
      method: "POST",
      body: JSON.stringify({
        mode: "preview",
        prompt: spec.prompt,
        ai_model: "latest",
        topology: "triangle",
        target_polycount: spec.polycount,
        should_remesh: true,
      }),
    });
  } catch (err) {
    console.warn(`[meshy] ${spec.id}: preview with ai_model=latest failed, retrying meshy-6:`, err);
    preview = await api("", {
      method: "POST",
      body: JSON.stringify({
        mode: "preview",
        prompt: spec.prompt,
        ai_model: "meshy-6",
        topology: "triangle",
        target_polycount: spec.polycount,
        should_remesh: true,
      }),
    });
  }

  const prevDone = await poll(preview.result, `${spec.id}/preview`);
  console.log(`[meshy] ${spec.id}: preview done (${preview.result}), starting PBR refine...`);

  const refine = await api("", {
    method: "POST",
    body: JSON.stringify({
      mode: "refine",
      preview_task_id: preview.result,
      enable_pbr: true,
      texture_prompt: spec.texturePrompt,
    }),
  });

  const refDone = await poll(refine.result, `${spec.id}/refine`);
  const glbUrl: string | undefined = refDone.model_urls?.glb ?? prevDone.model_urls?.glb;
  if (!glbUrl) throw new Error(`${spec.id}: no GLB url in response`);

  const buf = Buffer.from(await (await fetch(glbUrl)).arrayBuffer());
  writeFileSync(glbPath, buf);
  console.log(`[meshy] ${spec.id}: saved ${(buf.length / 1024 / 1024).toFixed(2)} MB -> ${glbPath}`);
}

await Promise.all(PROPS.map(generateProp));
console.log("[meshy] All hero props ready!");
