export enum ConnectionStatus {
  DISCONNECTED = "disicorrect_disconnected", // keeping standard or customized states
  CONNECTING = "connecting",
  CONNECTED = "connected",
  ERROR = "error",
}

export interface ChatMessage {
  id: string;
  sender: "user" | "model" | "system";
  text: string;
  timestamp: Date;
}

export interface VoiceOption {
  id: string;
  name: string;
}

export const AVAILABLE_VOICES: VoiceOption[] = [
  { id: "Puck", name: "Puck (Energetic, Playful)" },
  { id: "Charon", name: "Charon (Calm, Reflective)" },
  { id: "Kore", name: "Kore (Friendly, Warm)" },
  { id: "Fenrir", name: "Fenrir (Soft, Whispering)" },
  { id: "Zephyr", name: "Zephyr (Clear, Professional)" },
];
