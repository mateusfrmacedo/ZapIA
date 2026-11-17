import { randomInt, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

export type DownloadImage = () => Promise<{ bytes: Buffer; mimeType: string }>;
export type ImageRequest = { kind: "create" | "edit"; prompt: string };
export type ImageReply = { image: Buffer; description: string } | { text: string };

export const maxReferenceBytes = 10 * 1024 * 1024;
export const checkpoint = "qwen-image-2.1-step90000-Q4_K_M.gguf";

export function imageRequest(text: string, hasReference: boolean): ImageRequest | undefined {
  const command = text.trim().match(/^\/(imagem|editar)(?:\s+([\s\S]*))?$/i);
  if (command) {
    return { kind: command[1]!.toLowerCase() === "editar" ? "edit" : "create", prompt: command[2]?.trim() ?? "" };
  }
  const prompt = text.trim();
  if (/^(?:por favor[, ]+)?(?:cri[ae]|criar|ger[ae]|gerar|faça|faz|fazer|desenh[ae]|desenhar)\s+(?:(?:uma?|essa|esta)\s+)?(?:imagem|foto|ilustração|desenho|arte)\b/i.test(prompt)) {
    return { kind: "create", prompt };
  }
  if (/^(?:por favor[, ]+)?(?:edit[ae]|editar|alter[ae]|alterar|modifi(?:ca|que)|modificar)\s+(?:(?:[ae]ssa|esta|a|uma)\s+)?(?:imagem|foto|ilustração)\b/i.test(prompt) ||
      (hasReference && /^(?:por favor[, ]+)?(?:edit[ae]|editar|alter[ae]|alterar|modifi(?:ca|que)|modificar|tro(?:ca|que)|trocar|remov[ae]|remover|adicion[ae]|adicionar|mud[ae]|mudar|recort[ae]|recortar|melhor[ae]|melhorar|transform[ae]|transformar|deix[ae])\b/i.test(prompt))) {
    return { kind: "edit", prompt };
  }
}

type NodeLink = [string, number];
type Workflow = Record<string, { class_type: string; inputs: Record<string, string | number | NodeLink> }>;

function workflow(prompt: string, resolution: number, reference?: string): Workflow {
  const graph: Workflow = {
    model: { class_type: "UnetLoaderGGUF", inputs: { unet_name: checkpoint } },
    clip: { class_type: "CLIPLoader", inputs: { clip_name: "qwen3vl_8b_int8_convrot.safetensors", type: "qwen_image", device: "default" } },
    vae: { class_type: "VAELoader", inputs: { vae_name: "qwen_image_2.1_vae_bf16.safetensors" } },
    encode: {
      class_type: "TextEncodeQwenImage21",
      inputs: { clip: ["clip", 0], prompt, negative_prompt: " ", resolution },
    },
    cache: { class_type: "QwenImage21Cache", inputs: { model: ["model", 0], device: "auto", dtype: "default" } },
    sample: {
      class_type: "KSampler",
      inputs: {
        model: ["cache", 0], positive: ["encode", 0], negative: ["encode", 1], latent_image: ["encode", 2],
        seed: randomInt(2 ** 32), steps: 35, cfg: 5, sampler_name: "er_sde", scheduler: "simple", denoise: 1,
      },
    },
    decode: { class_type: "VAEDecode", inputs: { samples: ["sample", 0], vae: ["vae", 0] } },
    result: { class_type: "PreviewImage", inputs: { images: ["decode", 0] } },
  };
  if (reference) {
    graph.reference = { class_type: "LoadImage", inputs: { image: reference } };
    graph.encode!.inputs["images.image_1"] = ["reference", 0];
    graph.encode!.inputs.vae = ["vae", 0];
  }
  return graph;
}

type OutputImage = { filename: string; subfolder: string; type: string };
type History = Record<string, {
  status?: { status_str?: string; completed?: boolean };
  outputs?: { result?: { images?: OutputImage[] } };
}>;

export class ComfyImageEngine {
  private readonly baseUrl: string;

  constructor(port: number, private readonly resolution = 768) {
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error("ZAPIA_COMFYUI_PORT deve ser uma porta válida.");
    }
    if (!Number.isInteger(resolution) || resolution < 256 || resolution > 1024 || resolution % 32) {
      throw new Error("ZAPIA_IMAGE_RESOLUTION deve ser um múltiplo de 32 entre 256 e 1024.");
    }
    this.baseUrl = `http://127.0.0.1:${port}`;
  }

  async reply(request: ImageRequest, isCurrent: () => boolean, download?: DownloadImage): Promise<ImageReply> {
    if (!request.prompt) return { text: "Descreva a imagem que você quer criar ou como quer editá-la." };
    if (request.kind === "edit" && !download) {
      return { text: "Envie a foto com a instrução na legenda ou responda à foto que quer editar." };
    }

    const deadline = AbortSignal.timeout(20 * 60_000);
    const fetchComfy = async (path: string, init?: RequestInit) => {
      if (!isCurrent()) throw new Error("Pedido de imagem substituído.");
      if (deadline.aborted) throw new Error("A geração excedeu 20 minutos.");
      let response: Response;
      try {
        response = await fetch(this.baseUrl + path, {
          ...init,
          redirect: "error",
          signal: AbortSignal.any([deadline, AbortSignal.timeout(30_000)]),
        });
      } catch (error) {
        throw new Error("ComfyUI local indisponível ou sem resposta.", { cause: error });
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`ComfyUI recusou ${path.split("?")[0]} (HTTP ${response.status}). Confira os modelos e nós instalados.`);
      }
      return response;
    };

    let reference: string | undefined;
    if (request.kind === "edit" && download) {
      const { bytes, mimeType } = await download();
      const extension = ({ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" } as Record<string, string>)[mimeType];
      if (!extension || !bytes.length || bytes.length > maxReferenceBytes) {
        return { text: "Envie uma foto JPEG, PNG ou WebP de até 10 MB." };
      }
      const form = new FormData();
      form.append("image", new Blob([Uint8Array.from(bytes)], { type: mimeType }), `${randomUUID()}.${extension}`);
      form.append("subfolder", "zapia");
      const uploaded = await (await fetchComfy("/upload/image", { method: "POST", body: form })).json() as { name: string; subfolder: string };
      reference = uploaded.subfolder ? `${uploaded.subfolder}/${uploaded.name}` : uploaded.name;
    }

    const submitted = await (await fetchComfy("/prompt", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt: workflow(request.prompt, this.resolution, reference) }),
    })).json() as { prompt_id?: string };
    if (!submitted.prompt_id) throw new Error("ComfyUI não retornou o ID da geração.");

    while (isCurrent()) {
      const history = await (await fetchComfy(`/history/${encodeURIComponent(submitted.prompt_id)}`)).json() as History;
      const job = history[submitted.prompt_id];
      const result = job?.outputs?.result?.images?.[0];
      if (result) {
        const params = new URLSearchParams({ filename: result.filename, subfolder: result.subfolder, type: result.type });
        const response = await fetchComfy(`/view?${params}`);
        return {
          image: Buffer.from(await response.arrayBuffer()),
          description: request.kind === "edit" ? "[Imagem editada]" : "[Imagem gerada]",
        };
      }
      if (job?.status?.status_str === "error") throw new Error("O workflow de imagem falhou. Confira o log do ComfyUI.");
      if (job?.status?.completed) throw new Error("ComfyUI concluiu o workflow sem produzir uma imagem.");
      await delay(2_000);
    }
    throw new Error("Pedido de imagem substituído.");
  }
}
