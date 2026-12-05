export type PackId = 'karaoke-duo' | 'spleeter-five' | 'mdx-9703' | 'spleeter-two' | 'spleeter-four'
export interface ModelFile {
  name: string
  bytes: number
  sha256: string
}
export interface KaraokePack {
  id: PackId
  name: string
  stems: string[]
  description: string
  inference:
    | { type: 'mdx-vocals'; gain: number }
    | { type: 'spleeter-logits' | 'spleeter-magnitude' }
  base: string
  files: ModelFile[]
}
const uvrRelease =
  'https://github.com/k2-fsa/sherpa-onnx/releases/download/source-separation-models/'
export const karaokePacks: KaraokePack[] = [
  {
    id: 'spleeter-two',
    name: 'Spleeter 双轨',
    description: '快速分出人声和伴奏，适合实时跟唱',
    inference: { type: 'spleeter-magnitude' },
    stems: ['人声', '伴奏'],
    base: 'https://huggingface.co/csukuangfj/sherpa-onnx-spleeter-2stems-fp16/resolve/93ba771920ade509f8cbd6825b1a90856c797e08/',
    files: [
      {
        name: 'vocals.fp16.onnx',
        bytes: 19681017,
        sha256: '24cef84aedcd1fe87c0b743ef3370ad34dc1fabf6c9014d6128a75a538c7b668'
      },
      {
        name: 'accompaniment.fp16.onnx',
        bytes: 19681024,
        sha256: 'd14cea55793cc531a5875f5f4da08207d1c5ab9292e8e0099a104eecb014fcc0'
      }
    ]
  },
  {
    id: 'karaoke-duo',
    name: '轻量双轨',
    stems: ['人声', '伴奏'],
    description: 'UVR KARA · 分离主唱与伴奏，适合跟唱',
    inference: { type: 'mdx-vocals', gain: 1 },
    base: uvrRelease,
    files: [
      {
        name: 'UVR_MDXNET_KARA.onnx',
        bytes: 29704738,
        sha256: '4e1cddd765cac6a55785cf28938d02b4ca100cf9ad84d9d86ff1118a50fff8fe'
      }
    ]
  },
  {
    id: 'mdx-9703',
    name: 'MDX 9703',
    description: 'UVR 人声提取，内存占用高于 Spleeter 双轨',
    stems: ['人声', '伴奏'],
    inference: { type: 'mdx-vocals', gain: 1.03 },
    base: uvrRelease,
    files: [
      {
        name: 'UVR_MDXNET_1_9703.onnx',
        bytes: 29704740,
        sha256: '1edd6f6891afd845cdc5b325d008075007ccffa6965861ae88411396d60fcc03'
      }
    ]
  },
  {
    id: 'spleeter-four',
    name: 'Spleeter 四轨',
    description: '可单独调节鼓和贝斯，适合乐器练习',
    inference: { type: 'spleeter-magnitude' },
    stems: ['人声', '鼓', '贝斯', '其他'],
    base: 'https://huggingface.co/Best-Practice/spleeter-4stems-onnx/resolve/486643021f18a4d057d282fff1d11b89a30e9887/',
    files: [
      {
        name: 'vocals.fp16.onnx',
        bytes: 19714141,
        sha256: 'db47148ab1c52709ce694893f532c91abfe3edc4d46238939570e036a22878ca'
      },
      {
        name: 'drums.fp16.onnx',
        bytes: 19714140,
        sha256: '7ae4002e5633634674f74dc3356d5875b0da894d59ce0f60e844bb8f9cb8aa92'
      },
      {
        name: 'bass.fp16.onnx',
        bytes: 19714139,
        sha256: 'ba4c4949a27222492cca49859901a873b4b71461dc48c7c5a51f93d31eb11f55'
      },
      {
        name: 'other.fp16.onnx',
        bytes: 19714140,
        sha256: '3cc59116cb7195946ab9596d8ca25984d09c0f8a70db8cf85d063132f97bc61d'
      }
    ]
  },
  {
    id: 'spleeter-five',
    name: '乐器五轨',
    description: '分离人声、鼓、贝斯和钢琴，适合分部练习',
    inference: { type: 'spleeter-logits' },
    stems: ['人声', '鼓', '贝斯', '钢琴', '其他'],
    base: 'https://github.com/matthewbae/spleeter-onnx-models/releases/download/spleeter-5stems-onnx-v1/',
    files: [
      {
        name: 'spleeter-5stem-vocals-logits-fp16.onnx',
        bytes: 19662097,
        sha256: '26b640cfd7f782dbc4a6de0e1f85590ce86529d7c1bff78e4c0fc4551d4d97bd'
      },
      {
        name: 'spleeter-5stem-drums-logits-fp16.onnx',
        bytes: 19662464,
        sha256: '6f9343d65b5d56ba27d4dc0d5df026304c4437802b90d60e615063e56c7d87fe'
      },
      {
        name: 'spleeter-5stem-bass-logits-fp16.onnx',
        bytes: 19662446,
        sha256: 'a06adb692990dd3bb9aabf1cf3068b93036d1f6ae1aba68dc59a2d2230fdc650'
      },
      {
        name: 'spleeter-5stem-piano-logits-fp16.onnx',
        bytes: 19662381,
        sha256: '0c11f8124dc5dfe60229dd8c42c003d195aeae7830c8c7b598a84b29770e2d38'
      },
      {
        name: 'spleeter-5stem-other-logits-fp16.onnx',
        bytes: 19662448,
        sha256: '9638fb7dbc8a3bdcf28d68dd1a4c0bf57d5af339d434f9ccd53d6f0c0744b039'
      }
    ]
  }
]
export function packBytes(pack: KaraokePack) {
  return pack.files.reduce((sum, file) => sum + file.bytes, 0)
}
export type ModelPhase =
  | 'absent'
  | 'probing'
  | 'downloading'
  | 'paused'
  | 'verifying'
  | 'ready'
  | 'failed'
  | 'cancelled'
export interface ModelDownload {
  id: PackId
  phase: ModelPhase
  bytes: number
  message: string
  createdAt: number
  historyHidden?: boolean
  speed?: number
}
export interface SeparatedAudio {
  sampleRate: number
  stems: Float32Array[][]
}
export interface KaraokeApi {
  status(): Promise<ModelDownload[]>
  download(id: PackId): Promise<void>
  pause(id: PackId): Promise<void>
  cancel(id: PackId, keepRecord?: boolean): Promise<void>
  forget(id: PackId): Promise<void>
  openLocation(id: PackId): Promise<void>
  remove(id: PackId): Promise<void>
  separate(id: PackId, samples: Float32Array[], sampleRate: number): Promise<SeparatedAudio>
  fileSize(url: string): Promise<number>
  readFile(url: string, start: number, end: number): Promise<Uint8Array>
  release(): Promise<void>
  subscribe(callback: (state: ModelDownload) => void): () => void
}
export const modelPhaseLabel: Record<ModelPhase, string> = {
  absent: '未安装',
  probing: '正在测速',
  downloading: '正在下载',
  paused: '已暂停',
  verifying: '正在校验',
  ready: '已安装',
  failed: '下载失败',
  cancelled: '已取消'
}
