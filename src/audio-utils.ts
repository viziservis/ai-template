/**
 * Utilities for Realtime PCM audio streaming (bi-directional client-server).
 * 
 * - Input: 16kHz raw PCM 16-bit Signed Integer (little-endian)
 * - Output: 24kHz raw PCM 16-bit Signed Integer (little-endian)
 */

/**
 * Converts a Float32Array from browser mic with 16kHz sample rate
 * into an Int16 little-endian buffer and then into a Base64-encoded string.
 */
export function float32ToPCMBase64(float32: Float32Array): string {
  const buffer = new ArrayBuffer(float32.length * 2);
  const view = new DataView(buffer);
  
  for (let i = 0; i < float32.length; i++) {
    // Clamp to [-1, 1]
    const s = Math.max(-1, Math.min(1, float32[i]));
    // Scale to signed 16-bit integer
    const sample = s < 0 ? s * 0x8000 : s * 0x7fff;
    view.setInt16(i * 2, sample, true); // true = little-endian
  }
  
  // Convert ArrayBuffer to Base64
  let binary = "";
  const bytes = new Uint8Array(buffer);
  const len = bytes.byteLength;
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return window.btoa(binary);
}

/**
 * Converts a Base64-encoded string of Int16 little-endian PCM (24kHz from Gemini)
 * into a Float32Array for Web Audio API playback.
 */
export function base64ToFloat32(base64: string): Float32Array {
  const binaryString = window.atob(base64);
  const len = binaryString.length;
  const numSamples = len / 2;
  const float32Array = new Float32Array(numSamples);
  
  const arrayBuffer = new ArrayBuffer(len);
  const uint8View = new Uint8Array(arrayBuffer);
  for (let i = 0; i < len; i++) {
    uint8View[i] = binaryString.charCodeAt(i);
  }
  
  const dataView = new DataView(arrayBuffer);
  for (let i = 0; i < numSamples; i++) {
    const int16Val = dataView.getInt16(i * 2, true); // true = little-endian
    float32Array[i] = int16Val / 32768.0;
  }
  
  return float32Array;
}
