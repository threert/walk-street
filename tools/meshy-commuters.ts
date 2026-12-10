// Generates 2 photoreal clothed Japanese Tokyo pedestrians via Meshy 7.5 PBR -> walk-street/meshy/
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

const PEDS = [
  {
    id: "jp_commuter_m",
    prompt:
      "Photorealistic modern Japanese Tokyo male commuter walking forward in mid-stride, wearing a tailored dark navy wool overcoat over a crisp white shirt and charcoal trousers, dark leather dress shoes, carrying a slim black leather briefcase in one hand, natural black hair, realistic full-body proportions, standing upright with feet on Y=0, facing +Z",
    texturePrompt:
      "Photorealistic PBR fabric: matte dark navy wool overcoat, crisp cotton collar, charcoal wool trousers, polished dark leather shoes and briefcase, realistic skin tone and dark hair",
    polycount: 22000,
  },
  {
    id: "jp_commuter_f",
    prompt:
      "Photorealistic modern Japanese Tokyo female pedestrian strolling forward in natural mid-stride, wearing a stylish warm camel-beige trench coat over a dark knit sweater and pleated midi skirt, dark ankle boots, carrying a small brown leather shoulder tote bag, dark brown shoulder-length hair, realistic full-body proportions, standing upright with feet on Y=0, facing +Z",
    texturePrompt:
      "Photorealistic PBR fabric: woven warm camel-beige cotton trench coat, dark charcoal knitwear, matte leather tote bag and ankle boots, natural skin and dark hair",
    polycount: 22000,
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

async function generateOne(spec: (typeof PEDS)[number]) {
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

await Promise.all(PEDS.map(generateOne));
console.log("[meshy-commuters] Ready!");
