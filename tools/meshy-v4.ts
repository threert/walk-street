// Generates 4 additional Meshy 7.5 (ai_model: "latest") PBR foreground hero props to match photoreal reference:
// hydrangea_pot, cafe_bistro_set, hydrant_jp, planter_olive -> walk-street/meshy/*.glb
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const outDir = join(root, "meshy");
mkdirSync(outDir, { recursive: true });

const envText = readFileSync(join(homedir(), "code/.env"), "utf8");
const keyMatch = envText.match(/^MESHY_API_KEY=(.+)$/m);
if (!keyMatch) throw new Error("MESHY_API_KEY not found in ~/code/.env");
const API_KEY = keyMatch[1].trim().replace(/^["']|["']$/g, "");

const BASE = "https://api.meshy.ai/openapi/v2/text-to-3d";
const HEADERS = { Authorization: `Bearer ${API_KEY}`, "Content-Type": "application/json" };

const PROPS = [
  {
    id: "hydrangea_pot",
    prompt:
      "Lush blooming blue and lavender hydrangea shrub planted in a weathered rounded brown terracotta clay planter pot, rich layered green foliage leaves and three full round hydrangea flower clusters, photorealistic Japanese cafe sidewalk plant, standing upright on Y=0",
    texturePrompt:
      "Photorealistic PBR: dusty weathered terracotta clay pot with mineral water stains near bottom, vibrant blue-violet hydrangea petals with delicate shading, deep natural green serrated leaves with realistic sheen",
    polycount: 28000,
  },
  {
    id: "cafe_bistro_set",
    prompt:
      "Outdoor Tokyo sidewalk cafe bistro set: one round natural slatted wood tabletop on black cast-iron pedestal base, two matching slatted wood and black steel folding bistro chairs facing the table, small clear glass vase with fresh yellow and pink wildflowers and two white ceramic coffee cups on tabletop, realistic detailed street furniture, standing upright on Y=0",
    texturePrompt:
      "Warm honey-toned weathered teak wood slats with wood grain, matte black powder-coated steel frames with subtle edge wear, ceramic coffee cups and delicate colorful wildflowers in small vase, photorealistic PBR",
    polycount: 32000,
  },
  {
    id: "hydrant_jp",
    prompt:
      "Single weathered red cast-iron urban street fire hydrant with octagonal domed top cap, two side hose nozzles with chains, lower bolted flange ring, chipped red paint showing dark iron patina, photorealistic street infrastructure, single standalone object upright on Y=0",
    texturePrompt:
      "Aged crimson red painted cast iron with subtle chipped edges, faint rust runoff around nozzle caps and lower bolts, realistic metallic/roughness variation, photorealistic PBR",
    polycount: 18000,
  },
  {
    id: "planter_olive",
    prompt:
      "Small potted Japanese ficus and olive shrub in a weathered matte grey concrete cylindrical sidewalk planter pot, organic branching woody stems and layered lush green foliage, realistic cafe entrance greenery, standing upright on Y=0",
    texturePrompt:
      "Weathered porous grey concrete pot with damp dark mineral staining near base, dark brown soil, realistic natural olive-green foliage leaves with slight specular sheen, photorealistic PBR",
    polycount: 24000,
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

async function generateProp(spec: (typeof PROPS)[number]) {
  const glbPath = join(outDir, `${spec.id}.glb`);
  if (existsSync(glbPath)) {
    console.log(`[meshy] ${spec.id}: already exists`);
    return;
  }
  console.log(`[meshy] ${spec.id}: starting preview (ai_model=latest)...`);
  const preview = await api("", {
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
  const prevDone = await poll(preview.result, `${spec.id}/preview`);
  console.log(`[meshy] ${spec.id}: preview done, starting PBR refine...`);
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
  if (!glbUrl) throw new Error(`${spec.id}: no GLB url`);
  const buf = Buffer.from(await (await fetch(glbUrl)).arrayBuffer());
  writeFileSync(glbPath, buf);
  console.log(`[meshy] ${spec.id}: saved ${(buf.length / 1024 / 1024).toFixed(2)} MB`);
}

await Promise.all(PROPS.map(generateProp));
console.log("[meshy-v4] All 4 hero props ready!");
