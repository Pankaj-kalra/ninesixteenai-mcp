/** The AI files come with this package (vendor/), served by the local page server. Nothing is loaded from the internet. */
export const cdnEnabled = (_search: string) => false
export const ffmpegBases = (_mt: boolean, _origin: string, _useCdn: boolean): string[] => ['native']
export const aiSources = (origin: string, _useCdn: boolean): Array<{ wasm: string; model: string }> => [
  { wasm: `${origin}/mediapipe/wasm`, model: `${origin}/models/efficientdet_lite2.tflite` },
]
