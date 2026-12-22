import { loadEnv } from "./env.js";

loadEnv();

const ENDPOINT = process.env.BUFFER_ENDPOINT || "https://api.buffer.com";
const UPLOADS = process.env.BUFFER_UPLOADS || "https://uploads.buffer.com/uploads";

function key() {
  const k = process.env.BUFFER_API_KEY;
  if (!k) throw new Error("Falta BUFFER_API_KEY en .env");
  return k;
}

export async function gql(query, variables = {}) {
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key()}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json().catch(() => ({}));
  if (json.errors?.length) {
    throw new Error("Buffer: " + json.errors.map((e) => e.message).join(" | "));
  }
  if (!res.ok) throw new Error(`Buffer HTTP ${res.status}`);
  return json.data;
}

export async function getAccount() {
  const d = await gql(`{ account { id email timezone organizations { id name } } }`);
  return d.account;
}

// Posts de la organización, con sus métricas (vistas, retención…).
export async function getPosts(organizationId, limit = 200) {
  const d = await gql(
    `query($org: OrganizationId!){ posts(input:{organizationId:$org}) { edges { node { id text status channelService sentAt dueAt metricsUpdatedAt metrics { type value } } } } }`,
    { org: organizationId }
  );
  return (d.posts?.edges || []).map((e) => e.node).slice(0, limit);
}

export async function getChannels(organizationId) {
  const d = await gql(
    `query($org: OrganizationId!){ channels(input:{organizationId:$org}) { id name service } }`,
    { org: organizationId }
  );
  return d.channels;
}

async function tusUpload(file, organizationId) {
  const { readFileSync } = await import("node:fs");
  const { basename } = await import("node:path");
  const bytes = readFileSync(file);
  const b64 = (s) => Buffer.from(s, "utf8").toString("base64");
  const headers = {
    Authorization: `Bearer ${key()}`,
    "Tus-Resumable": "1.0.0",
    "Upload-Length": String(bytes.length),
    "Upload-Metadata": `filename ${b64(basename(file))},organizationId ${b64(organizationId)}`,
    "Content-Type": "application/offset+octet-stream",
  };

  const res = await fetch(UPLOADS, { method: "POST", headers, body: bytes });
  const text = await res.text();
  let asset = null;
  try {
    const json = JSON.parse(text);
    asset = json.asset || json;
  } catch {
    /* sin JSON */
  }
  if (asset?.id) return asset;

  const location = res.headers.get("location");
  if (!location) {
    throw new Error(`Subida fallida (${res.status}): ${text.slice(0, 200)}`);
  }
  const url = location.startsWith("http") ? location : new URL(location, UPLOADS).href;
  const patch = await fetch(url, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${key()}`,
      "Tus-Resumable": "1.0.0",
      "Upload-Offset": "0",
      "Content-Type": "application/offset+octet-stream",
    },
    body: bytes,
  });
  const ptext = await patch.text();
  try {
    const json = JSON.parse(ptext);
    if (json.asset?.id) return json.asset;
    if (json.id) return json;
  } catch {
    /* nada */
  }
  throw new Error(`Subida sin id (${patch.status}): ${ptext.slice(0, 200)}`);
}

export async function waitReady(organizationId, assetId, tries = 10) {
  for (let i = 0; i < tries; i++) {
    const d = await gql(
      `query($org: OrganizationId!, $ids: [AssetId!]!){ assets(input:{organizationId:$org, ids:$ids}) { edges { node { id status } } } }`,
      { org: organizationId, ids: [assetId] }
    );
    const node = d.assets?.edges?.[0]?.node;
    if (node?.status === "ready") return node;
    await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
  }
  return null;
}

export async function uploadVideo(file, organizationId) {
  const asset = await tusUpload(file, organizationId);
  if (asset.status && asset.status !== "ready") {
    await waitReady(organizationId, asset.id);
  }
  return asset.id;
}

function metadataFor(service, text) {
  if (service === "instagram") return { instagram: { type: "reel", shouldShareToFeed: true } };
  if (service === "tiktok") return { tiktok: { title: text.slice(0, 90), isAiGenerated: false } };
  if (service === "youtube") return { youtube: { title: text.slice(0, 90), type: "short" } };
  return undefined;
}

export async function createVideoPost({ channelId, service, text, assetId, dueAt, saveToDraft = false }) {
  const mutation = `mutation($input: CreatePostInput!){
    createPost(input: $input) {
      ... on PostActionSuccess { post { id text dueAt status } }
      ... on MutationError { message }
    }
  }`;
  const input = {
    channelId,
    text,
    assets: [{ video: { id: assetId, metadata: { thumbnailOffset: 1500 } } }],
    schedulingType: "automatic",
    saveToDraft,
  };
  const meta = metadataFor(service, text);
  if (meta) input.metadata = meta;
  if (dueAt) {
    input.mode = "customScheduled";
    input.dueAt = dueAt;
  } else {
    input.mode = "shareNow";
  }
  const d = await gql(mutation, { input });
  const out = d.createPost;
  if (out?.message) throw new Error("Buffer: " + out.message);
  return out.post;
}
