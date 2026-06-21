import React, { useState, useEffect, useRef } from "react";
import { onAuthStateChanged, signOut, User } from "firebase/auth";
import { auth } from "./firebase";
import Auth from "./components/Auth";
import { float32ToPCMBase64, base64ToFloat32 } from "./audio-utils";
import { AVAILABLE_VOICES, ConnectionStatus, ChatMessage } from "./types";
import {
  Mic,
  MicOff,
  LogOut,
  Sparkles,
  PhoneCall,
  Volume2,
  VolumeX,
  Play,
  Square,
  Activity,
  History,
  Terminal,
  Settings,
  Sliders,
  HelpCircle,
  Clock,
  Wifi,
  ChevronDown,
  RefreshCw,
  User as UserIcon
} from "lucide-react";

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authChecking, setAuthChecking] = useState(true);

  // Connection settings
  const [voiceName, setVoiceName] = useState("Zephyr");
  const [modality, setModality] = useState<"AUDIO" | "TEXT">("AUDIO");
  const [systemInstruction, setSystemInstruction] = useState(
    "You are a helpful, ultra-fast verbal chatbot. Respond in extremely short, direct, friendly human sentences suitable for audio chat. Never use bullet points or lists. Stay casual and helpful."
  );
  
  // App UI/diagnostics states
  const [status, setStatus] = useState<ConnectionStatus>(ConnectionStatus.DISCONNECTED);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [transcripts, setTranscripts] = useState<ChatMessage[]>([]);
  const [showSettings, setShowSettings] = useState(false);
  const [isAiResponding, setIsAiResponding] = useState(false);
  const [typedMessage, setTypedMessage] = useState("");

  // Diagnostic counters
  const [bytesUploaded, setBytesUploaded] = useState(0);
  const [bytesDownloaded, setBytesDownloaded] = useState(0);
  const [sessionStartTime, setSessionStartTime] = useState<number | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  // References for WebAudio
  const wsRef = useRef<WebSocket | null>(null);
  const inputAudioCtxRef = useRef<AudioContext | null>(null);
  const outputAudioCtxRef = useRef<AudioContext | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const scriptProcessorRef = useRef<ScriptProcessorNode | null>(null);
  const animationFrameRef = useRef<number | null>(null);

  // Audio queue tracking for gapless playback & interruption
  const nextStartTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  
  // Live mic audio level calculation
  const [micVolume, setMicVolume] = useState(0);

  // Scroll ref for transcripts
  const bottomScrollRef = useRef<HTMLDivElement | null>(null);

  // Track timer
  useEffect(() => {
    let timer: any;
    if (status === ConnectionStatus.CONNECTED && sessionStartTime) {
      timer = setInterval(() => {
        setElapsedSeconds(Math.floor((Date.now() - sessionStartTime) / 1000));
      }, 1000);
    } else {
      setElapsedSeconds(0);
    }
    return () => clearInterval(timer);
  }, [status, sessionStartTime]);

  // Auth observer
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setAuthChecking(false);
    });
    return () => unsubscribe();
  }, []);

  // Auto-scroll transcripts
  useEffect(() => {
    if (bottomScrollRef.current) {
      bottomScrollRef.current.scrollIntoView({ behavior: "smooth" });
    }
  }, [transcripts]);

  const stopAllAudioPlayback = () => {
    console.log("[AUDIO] Resetting queue and stopping active sources.");
    activeSourcesRef.current.forEach((src) => {
      try {
        src.stop();
      } catch (e) {
        // Already stopped
      }
    });
    activeSourcesRef.current = [];
    nextStartTimeRef.current = 0;
    setIsAiResponding(false);
  };

  const handleDisconnect = () => {
    setStatus(ConnectionStatus.DISCONNECTED);
    setErrorText(null);
    stopAllAudioPlayback();

    // Close ws
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }

    // Stop recording and close nodes
    if (scriptProcessorRef.current) {
      scriptProcessorRef.current.disconnect();
      scriptProcessorRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((track) => track.stop());
      micStreamRef.current = null;
    }
    if (inputAudioCtxRef.current) {
      inputAudioCtxRef.current.close().catch(console.error);
      inputAudioCtxRef.current = null;
    }
    if (outputAudioCtxRef.current) {
      outputAudioCtxRef.current.close().catch(console.error);
      outputAudioCtxRef.current = null;
    }
    if (animationFrameRef.current) {
      cancelAnimationFrame(animationFrameRef.current);
      animationFrameRef.current = null;
    }
    setMicVolume(0);
    setSessionStartTime(null);
  };

  const handleConnect = async () => {
    if (status !== ConnectionStatus.DISCONNECTED) return;
    setStatus(ConnectionStatus.CONNECTING);
    setErrorText(null);
    setBytesUploaded(0);
    setBytesDownloaded(0);

    // Append diagnostics block
    addSystemLog("Initiating local AudioEngine contexts...");

    try {
      // 1. Setup media devices
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      micStreamRef.current = stream;

      // 2. Initialize input AudioContext at 16000Hz (downsamples mic automatically)
      const inputCtx = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 16000 });
      inputAudioCtxRef.current = inputCtx;

      // 3. Initialize output AudioContext at 24000Hz (native sample rate of Gemini Live)
      const outputCtx = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
      outputAudioCtxRef.current = outputCtx;

      // Ensure contexts are running (avoid browser autoplay block rules)
      if (inputCtx.state === "suspended") await inputCtx.resume();
      if (outputCtx.state === "suspended") await outputCtx.resume();

      // 4. Setup microphone audio raw capture processor
      const source = inputCtx.createMediaStreamSource(stream);
      // Using 2048 or 4096 buffer size
      const processor = inputCtx.createScriptProcessor(4096, 1, 1);
      
      source.connect(processor);
      processor.connect(inputCtx.destination);
      scriptProcessorRef.current = processor;

      // 5. Connect WebSocket proxy
      const isSecure = window.location.protocol === "https:";
      const wsProtocol = isSecure ? "wss:" : "ws:";
      const targetUrl = `${wsProtocol}//${window.location.host}/api/live?voice=${encodeURIComponent(voiceName)}&modality=${modality}&systemInstruction=${encodeURIComponent(systemInstruction)}`;
      
      console.log(`[CLIENT] Connecting to WebSocket: ${targetUrl}`);
      const ws = new WebSocket(targetUrl);
      wsRef.current = ws;

      processor.onaudioprocess = (e) => {
        // Calculate raw input mic amplitude for visual feedback
        const inputData = e.inputBuffer.getChannelData(0);
        let sum = 0;
        for (let i = 0; i < inputData.length; i++) {
          sum += inputData[i] * inputData[i];
        }
        const rms = Math.sqrt(sum / inputData.length);
        // Normalize for visual feedback value [0, 1]
        setMicVolume(Math.min(1, rms * 8));

        // Skip sending if muted or connection is not fully ready
        if (isMuted || ws.readyState !== WebSocket.OPEN) return;

        // Convert Float32 captured at 16kHz to Signed 16-bit PCM little-endian Base64
        const b64pcm = float32ToPCMBase64(inputData);
        ws.send(JSON.stringify({ audio: b64pcm }));
        setBytesUploaded((prev) => prev + b64pcm.length);
      };

      ws.onopen = () => {
        console.log("[CLIENT] WebSocket proxy channel opened.");
        setStatus(ConnectionStatus.CONNECTED);
        setSessionStartTime(Date.now());
        if (modality === "TEXT") {
          addSystemLog("Symmetric TEXT-ONLY (No Voice) live session established with Gemini!");
        } else {
          addSystemLog("Symmetric low-latency voice WebSocket session established with Gemini!");
        }
      };

      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);

          if (data.error) {
            setErrorText(data.error);
            handleDisconnect();
            return;
          }

          // Handle Model Audio Chunk
          if (data.audio) {
            setBytesDownloaded((prev) => prev + data.audio.length);
            if (modality !== "TEXT") {
              setIsAiResponding(true);
              playAudioChunk(data.audio);
            }
          }

          // Handle Model transcript text updates
          if (data.modelTranscript) {
            appendChatBubble("model", data.modelTranscript);
          }

          // Handle model interrupted (user spoke over)
          if (data.interrupted) {
            console.log("[CLIENT] Gemini interrupted by user voice.");
            stopAllAudioPlayback();
            addSystemLog("Gemini auto-interrupted by voice detection.");
          }

          if (data.turnComplete) {
            setIsAiResponding(false);
          }
        } catch (err) {
          console.error("Error reading socket payload:", err);
        }
      };

      ws.onerror = (e) => {
        console.error("Socket link error:", e);
        setErrorText("Lost connection with backend audio proxy.");
        handleDisconnect();
      };

      ws.onclose = () => {
        console.log("Upstream WebSocket disconnected.");
        handleDisconnect();
      };

    } catch (err: any) {
      console.error("Failed to start voice chat:", err);
      setErrorText(err.message || "Microphone authorization requested or socket channel missing.");
      setStatus(ConnectionStatus.DISCONNECTED);
    }
  };

  const playAudioChunk = (b64Audio: string) => {
    const playCtx = outputAudioCtxRef.current;
    if (!playCtx) return;

    try {
      // Decode Int16 PCM Base64 to Float32 input Array
      const float32Samples = base64ToFloat32(b64Audio);

      // Create Web Audio Buffer at 24000Hz output
      const audioBuffer = playCtx.createBuffer(1, float32Samples.length, 24000);
      audioBuffer.getChannelData(0).set(float32Samples);

      // Setup audio source
      const source = playCtx.createBufferSource();
      source.buffer = audioBuffer;
      source.connect(playCtx.destination);

      // Clean finished audio sources dynamically from active array
      source.onended = () => {
        activeSourcesRef.current = activeSourcesRef.current.filter((s) => s !== source);
      };

      // Push into tracker
      activeSourcesRef.current.push(source);

      // Precise Scheduling Algorithm to eliminate gaps and clicks from jitter
      const currentTime = playCtx.currentTime;
      if (nextStartTimeRef.current < currentTime) {
        // Reset or catch-up if output buffer ran dry (small delay for padding)
        nextStartTimeRef.current = currentTime + 0.04;
      }

      source.start(nextStartTimeRef.current);
      nextStartTimeRef.current += audioBuffer.duration;

    } catch (playbackErr) {
      console.error("Audio block playback failure:", playbackErr);
    }
  };

  const appendChatBubble = (sender: "user" | "model", text: string) => {
    setTranscripts((prev) => {
      // Aggregate consecutive same-speaker messages to avoid bubbles noise
      if (prev.length > 0 && prev[prev.length - 1].sender === sender) {
        const last = prev[prev.length - 1];
        // Only append if it's not a duplicate chunk
        if (!last.text.endsWith(text) || text.length < 4) {
          const updated = [...prev];
          updated[updated.length - 1] = {
            ...last,
            text: last.text + " " + text,
            timestamp: new Date()
          };
          return updated;
        }
      }
      return [
        ...prev,
        {
          id: Math.random().toString(),
          sender,
          text,
          timestamp: new Date()
        }
      ];
    });
  };

  const sendTextMessage = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!typedMessage.trim() || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    
    // Send typed client message directly through the live channel
    wsRef.current.send(JSON.stringify({ text: typedMessage }));
    appendChatBubble("user", typedMessage);
    setTypedMessage("");
  };

  const addSystemLog = (text: string) => {
    setTranscripts((prev) => [
      ...prev,
      {
        id: Math.random().toString(),
        sender: "system",
        text,
        timestamp: new Date()
      }
    ]);
  };

  const logout = () => {
    handleDisconnect();
    signOut(auth);
  };

  if (authChecking) {
    return (
      <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center text-slate-150">
        <div className="flex flex-col items-center space-y-4">
          <RefreshCw className="h-10 w-10 text-cyan-500 animate-spin" />
          <p className="text-sm font-mono text-cyan-400">Loading Client Environment...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans transition-all duration-300">
      {/* Dynamic Header */}
      <header className="border-b border-slate-900 bg-slate-955/80 backdrop-blur-md px-6 py-4 flex justify-between items-center sticky top-0 z-50">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-gradient-to-br from-cyan-500 to-indigo-600 rounded-xl shadow-lg ring-1 ring-cyan-400/20">
            <Sparkles className="h-5 w-5 text-white" />
          </div>
          <div>
            <h1 className="text-md font-bold text-white tracking-tight flex items-center gap-1.5">
              Gemini Live Voice
              <span className="text-[10px] font-mono bg-cyan-500/10 text-cyan-400 border border-cyan-500/20 px-2 py-0.5 rounded-full uppercase">
                3.1-Live-Preview
              </span>
            </h1>
            <p className="text-xs text-slate-405 font-mono hidden sm:block">Bi-Directional PCM Streaming Tunnel</p>
          </div>
        </div>

        {user && (
          <div className="flex items-center gap-2 sm:gap-4">
            <div className="hidden md:flex flex-col items-end text-xs font-mono">
              <span className="text-slate-200 flex items-center gap-1">
                <UserIcon className="h-3 w-3 text-cyan-400" />
                {user.email || user.phoneNumber || "Secure Guest"}
              </span>
              <span className="text-[10px] text-slate-500">Firebase Authenticated</span>
            </div>
            
            <button
              onClick={() => setShowSettings(!showSettings)}
              className={`p-2 rounded-xl border transition-all cursor-pointer ${
                showSettings 
                  ? "bg-slate-800 border-cyan-500 text-cyan-400" 
                  : "bg-slate-900 border-slate-800 text-slate-400 hover:text-white"
              }`}
              title="Toggle Config Panel"
            >
              <Settings className="h-4 w-4" />
            </button>

            <button
              onClick={logout}
              className="p-2 bg-red-500/10 border border-red-500/20 hover:bg-red-500/20 hover:border-red-500/30 text-red-400 rounded-xl transition-all cursor-pointer flex items-center gap-1.5 text-xs font-semibold"
              title="Sign Out"
            >
              <LogOut className="h-4 w-4" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        )}
      </header>

      {/* Main Container */}
      <main className="flex-1 flex flex-col md:grid md:grid-cols-12 max-w-7xl w-full mx-auto p-4 sm:p-6 gap-6 overflow-hidden">
        {!user ? (
          /* Unauth State wrapper */
          <div className="col-span-12 flex items-center justify-center my-auto py-12">
            <Auth onAuthSuccess={() => addSystemLog("Authentication success. Session initialized.")} />
          </div>
        ) : (
          /* Main application layout content */
          <>
            {/* Live Visual Waveform Ring and Control Stage (8 Col Desktop) */}
            <div className={`col-span-12 ${showSettings ? "lg:col-span-8" : "col-span-12"} flex flex-col gap-6`}>
              {/* Connection Diagnostics Banner */}
              {status === ConnectionStatus.CONNECTED && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-900/60 border border-slate-800/80 p-3 rounded-2xl text-[11px] font-mono text-slate-400">
                  <div className="flex items-center gap-1.5">
                    <Wifi className="h-3.5 w-3.5 text-emerald-400 animate-pulse" />
                    <span>Latent link: <strong className="text-emerald-400">Active</strong></span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Clock className="h-3.5 w-3.5 text-cyan-400" />
                    <span>Duration: <strong className="text-slate-200">{elapsedSeconds}s</strong></span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Volume2 className="h-3.5 w-3.5 text-indigo-400" />
                    <span>Up PCM: <strong className="text-slate-200">{(bytesUploaded / 1024).toFixed(1)} KB</strong></span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Mic className="h-3.5 w-3.5 text-purple-400" />
                    <span>Down PCM: <strong className="text-slate-200">{(bytesDownloaded / 1024).toFixed(1)} KB</strong></span>
                  </div>
                </div>
              )}

              {/* Main Stage Panel */}
              <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 flex flex-col items-center justify-center relative min-h-[380px] overflow-hidden group">
                <div className="absolute top-4 left-4 flex items-center gap-2">
                  <span className={`w-2.5 h-2.5 rounded-full ${
                    status === ConnectionStatus.CONNECTED 
                      ? "bg-emerald-500 animate-ping" 
                      : status === ConnectionStatus.CONNECTING 
                      ? "bg-amber-500 animate-pulse" 
                      : "bg-slate-650"
                  }`} />
                  <span className="text-[11px] font-mono uppercase tracking-widest text-slate-400">
                    {status}
                  </span>
                </div>

                {errorText && (
                  <div className="absolute top-12 left-4 right-4 p-3 bg-red-950/80 border border-red-500/20 rounded-xl text-xs text-red-350 z-20">
                    {errorText}
                  </div>
                )}

                {/* Modality Selector: Voice or No-Voice Text Only */}
                <div className="flex bg-slate-950 p-1 rounded-xl border border-slate-800 shrink-0 w-full max-w-xs mb-4 z-10">
                  <button
                    type="button"
                    disabled={status !== ConnectionStatus.DISCONNECTED}
                    onClick={() => setModality("AUDIO")}
                    className={`flex-1 py-1.5 text-xs font-semibold rounded-lg transition-all ${
                      status === ConnectionStatus.DISCONNECTED ? "cursor-pointer" : "cursor-not-allowed opacity-60"
                    } ${
                      modality === "AUDIO"
                        ? "bg-slate-800 text-cyan-400 shadow-sm"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    🗣️ Voice Chat
                  </button>
                  <button
                    type="button"
                    disabled={status !== ConnectionStatus.DISCONNECTED}
                    onClick={() => setModality("TEXT")}
                    className={`flex-1 py-1.5 text-xs font-semibold rounded-lg transition-all ${
                      status === ConnectionStatus.DISCONNECTED ? "cursor-pointer" : "cursor-not-allowed opacity-60"
                    } ${
                      modality === "TEXT"
                        ? "bg-slate-800 text-cyan-400 shadow-sm"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    🔇 No Voice (Text-only)
                  </button>
                </div>

                {/* Animated Ripple Waveform Ring */}
                <div className="my-6 relative flex items-center justify-center">
                  {/* Dynamic Backdrop pulse layer */}
                  {status === ConnectionStatus.CONNECTED && (
                    <>
                      {/* Pulse rings based on mic amplitude */}
                      <div 
                        className={`absolute rounded-full border border-cyan-500/25 transition-all duration-75`}
                        style={{
                          width: `${160 + (isMuted ? 0 : micVolume * 150)}px`,
                          height: `${160 + (isMuted ? 0 : micVolume * 150)}px`,
                          opacity: isMuted ? 0.05 : 0.6,
                        }}
                      />
                      <div 
                        className={`absolute rounded-full border border-indigo-500/15 transition-all duration-100 delay-75`}
                        style={{
                          width: `${210 + (isMuted ? 0 : micVolume * 220)}px`,
                          height: `${210 + (isMuted ? 0 : micVolume * 220)}px`,
                          opacity: isMuted ? 0.02 : 0.4,
                        }}
                      />

                      {/* AI Thinking / Generating animation layer */}
                      {isAiResponding && (
                        <div className="absolute inset-0 rounded-full border-2 border-dashed border-indigo-400/40 animate-spin [animation-duration:8s] w-[220px] h-[220px] -m-[30px]" />
                      )}
                    </>
                  )}

                  {/* Core Ring Button */}
                  <button
                    onClick={status === ConnectionStatus.CONNECTED ? handleDisconnect : handleConnect}
                    disabled={status === ConnectionStatus.CONNECTING}
                    className={`relative z-10 w-40 h-40 rounded-full flex flex-col items-center justify-center transition-all duration-300 shadow-2xl cursor-pointer select-none border-2 ${
                      status === ConnectionStatus.CONNECTED
                        ? isMuted
                          ? "bg-slate-950 border-red-500/60 text-red-400 hover:bg-slate-900"
                          : isAiResponding
                          ? "bg-gradient-to-tr from-indigo-950 to-purple-900 border-indigo-400 text-cyan-300 hover:opacity-90 animate-[pulse_1.5s_infinite]"
                          : "bg-slate-950 border-cyan-400 text-cyan-400 hover:bg-slate-900"
                        : "bg-gradient-to-br from-cyan-600 to-indigo-600 border-transparent text-white hover:scale-102 hover:shadow-cyan-500/20"
                    } disabled:opacity-50`}
                  >
                    {status === ConnectionStatus.CONNECTING ? (
                      <RefreshCw className="h-10 w-10 text-white animate-spin" />
                    ) : status === ConnectionStatus.CONNECTED ? (
                      isMuted ? (
                        <VolumeX className="h-12 w-12 mb-1" />
                      ) : (
                        <Mic className="h-12 w-12 mb-1 animate-pulse" />
                      )
                    ) : (
                      <Play className="h-12 w-12 mb-1 ml-1" />
                    )}
                    <span className="text-[11px] font-mono tracking-widest uppercase mt-2">
                      {status === ConnectionStatus.CONNECTED 
                        ? (isMuted ? "Muted" : (isAiResponding ? "Speaking" : "Listening"))
                        : "Connect Voice"
                      }
                    </span>
                  </button>
                </div>

                {/* Local Mic Toggle on/off control */}
                {status === ConnectionStatus.CONNECTED && (
                  <div className="mt-4 flex gap-4 z-10">
                    <button
                      onClick={() => setIsMuted(!isMuted)}
                      className={`px-6 py-2.5 rounded-full text-xs font-semibold flex items-center gap-2 border transition-all cursor-pointer ${
                        isMuted 
                          ? "bg-red-500/10 border-red-500/20 text-red-400 hover:bg-red-500/20" 
                          : "bg-slate-950 border-slate-800 text-slate-300 hover:text-white"
                      }`}
                    >
                      {isMuted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                      {isMuted ? "Microphone Disabled" : "Microphone Active"}
                    </button>
                    
                    <button
                      onClick={handleDisconnect}
                      className="px-6 py-2.5 rounded-full text-xs font-semibold bg-red-650 hover:bg-red-500 text-white flex items-center gap-2 transition-all cursor-pointer shadow-lg shadow-red-950/20"
                    >
                      <Square className="h-3.5 w-3.5" />
                      Disconnect
                    </button>
                  </div>
                )}

                <div className="mt-6 text-center text-xs text-slate-500 leading-relaxed font-mono max-w-sm">
                  {status === ConnectionStatus.CONNECTED 
                    ? "Audio is streamed back-and-forth natively. Adjust Voice preferences in the settings panel." 
                    : "Connect above to trigger natural voice dialogues. Uses low-latency 16-bit Signed PCM encoding."
                  }
                </div>
              </div>

              {/* Transcripts visual dialog stream */}
              <div className="bg-slate-900 border border-slate-800 rounded-3xl p-4 sm:p-6 flex flex-col flex-1 min-h-[300px] max-h-[450px]">
                <div className="flex justify-between items-center pb-4 border-b border-slate-800/70 mb-4 shrink-0">
                  <div className="flex items-center gap-2">
                    <Activity className="h-4 w-4 text-cyan-400" />
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">Live conversation transcripts</h3>
                  </div>
                  <button 
                    onClick={() => setTranscripts([])}
                    className="text-[10px] uppercase font-mono text-slate-500 hover:text-slate-350 transition-colors"
                  >
                    Clear History
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto space-y-4 pr-1 scrollbar-thin text-sm">
                  {transcripts.length === 0 ? (
                    <div className="h-full flex flex-col items-center justify-center text-center text-slate-600 py-12">
                      <Terminal className="h-8 w-8 mb-2 opacity-50" />
                      <p className="text-xs font-mono">No audio transcripts recorded yet are active.</p>
                      <p className="text-[10px] mt-1">Dialogue captures will populate reactively as vocal turns execute.</p>
                    </div>
                  ) : (
                    transcripts.map((msg) => {
                      if (msg.sender === "system") {
                        return (
                          <div key={msg.id} className="flex justify-center">
                            <span className="text-[10px] font-mono bg-cyan-950/40 border border-cyan-900/40 text-cyan-400 px-3 py-1 rounded-full text-center max-w-[85%]">
                              {msg.text}
                            </span>
                          </div>
                        );
                      }
                      
                      const isUser = msg.sender === "user";
                      return (
                        <div key={msg.id} className={`flex ${isUser ? "justify-end" : "justify-start"}`}>
                          <div className={`max-w-[85%] rounded-2xl px-4 py-3 border transition-all ${
                            isUser
                              ? "bg-slate-950 border-slate-800 text-slate-200 rounded-tr-none"
                              : "bg-gradient-to-br from-indigo-950/40 to-slate-900 border-indigo-950/50 text-white rounded-tl-none font-medium"
                          }`}>
                            <div className="flex items-center justify-between gap-6 mb-1">
                              <span className={`text-[10px] font-mono tracking-wider uppercase font-semibold ${
                                isUser ? "text-cyan-400" : "text-purple-400"
                              }`}>
                                {isUser ? "You" : `Gemini (${voiceName})`}
                              </span>
                              <span className="text-[9px] text-slate-605 font-mono">
                                {msg.timestamp.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
                              </span>
                            </div>
                            <p className="leading-relaxed whitespace-pre-wrap">{msg.text}</p>
                          </div>
                        </div>
                      );
                    })
                  )}
                  <div ref={bottomScrollRef} />
                </div>

                {/* Text input form for sending typed statements or operating in quiet / no-voice mode */}
                {status === ConnectionStatus.CONNECTED && (
                  <form onSubmit={sendTextMessage} className="flex gap-2 pt-3 border-t border-slate-800/60 shrink-0">
                    <input
                      type="text"
                      value={typedMessage}
                      onChange={(e) => setTypedMessage(e.target.value)}
                      placeholder={modality === "TEXT" ? "Type quiet statement to Gemini Live..." : "Speak or type statement here..."}
                      className="flex-1 bg-slate-950 border border-slate-800 rounded-xl px-4 py-2.5 text-xs text-white placeholder-slate-505 focus:outline-none focus:border-cyan-500 hover:border-slate-700 transition-all font-mono"
                    />
                    <button
                      type="submit"
                      disabled={!typedMessage.trim()}
                      className="px-4 py-2 bg-gradient-to-r from-cyan-600 to-indigo-600 hover:from-cyan-500 hover:to-indigo-500 disabled:opacity-30 disabled:from-slate-800 disabled:to-slate-800 text-white font-semibold text-xs rounded-xl transition-all flex items-center justify-center cursor-pointer"
                    >
                      Send
                    </button>
                  </form>
                )}
              </div>
            </div>

            {/* Sidebar Configurations (4 Col Desktop) */}
            {showSettings && (
              <div className="col-span-12 lg:col-span-4 bg-slate-900 border border-slate-800 rounded-3xl p-6 space-y-6 animate-fadeIn shrink-0">
                <div className="flex items-center justify-between pb-3 border-b border-slate-800">
                  <div className="flex items-center gap-2">
                    <Sliders className="h-4 w-4 text-cyan-400" />
                    <h3 className="text-sm font-semibold text-white">Gemini Live Config</h3>
                  </div>
                  <button 
                    onClick={() => setShowSettings(false)}
                    className="text-slate-400 hover:text-white text-xs cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>

                {/* Upstream Voice Selection */}
                <div className="space-y-2">
                  <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider block">
                    Vocal Persona / Speaker (PCM 24kHz)
                  </label>
                  <div className="relative">
                    <select
                      value={voiceName}
                      onChange={(e) => {
                        setVoiceName(e.target.value);
                        if (status === ConnectionStatus.CONNECTED) {
                          addSystemLog(`Upstream Voice switched to ${e.target.value}. Please reconnect to apply.`);
                        }
                      }}
                      className="w-full bg-slate-950 border border-slate-800 text-white rounded-xl py-3 px-4 text-sm focus:outline-none focus:border-cyan-500 appearance-none cursor-pointer"
                    >
                      {AVAILABLE_VOICES.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.name}
                        </option>
                      ))}
                    </select>
                    <ChevronDown className="absolute right-3.5 top-3.5 h-4 w-4 text-slate-400 pointer-events-none" />
                  </div>
                  <p className="text-[10px] text-slate-500 font-mono">
                    Model speech synth relies on top-quality prebuilt little-endian vocoders.
                  </p>
                </div>

                {/* Custom System Instruction prompt */}
                <div className="space-y-2">
                  <div className="flex justify-between items-center">
                    <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider block">
                      System prompts & Character
                    </label>
                    <span className="text-[10px] font-mono text-cyan-504">Server Instigated</span>
                  </div>
                  <textarea
                    rows={6}
                    value={systemInstruction}
                    onChange={(e) => {
                      setSystemInstruction(e.target.value);
                      if (status === ConnectionStatus.CONNECTED) {
                        addSystemLog("System Prompt edited. Reconnect to sync modifications.");
                      }
                    }}
                    placeholder="Enter Custom Instructions here..."
                    className="w-full bg-slate-950 border border-slate-800 text-xs text-slate-200 hover:text-white rounded-xl p-3.5 focus:outline-none focus:border-cyan-500 leading-relaxed font-mono"
                  />
                  <p className="text-[10px] text-slate-500">
                    Keep descriptions voice-optimized. Avoid instructions asking for tables, code loops, or markdown notation.
                  </p>
                </div>

                {/* Guidelines information */}
                <div className="p-4 bg-slate-950/50 border border-slate-800/80 rounded-xl space-y-2 text-xs text-slate-400 leading-relaxed">
                  <div className="flex items-center gap-2 text-white font-semibold">
                    <HelpCircle className="h-4 w-4 text-cyan-400" />
                    <span>How to chat effectively</span>
                  </div>
                  <ul className="list-disc list-inside space-y-1 font-mono text-[10px]">
                    <li>Ensure mic permission is allowlisted.</li>
                    <li>Wait for color change indication.</li>
                    <li>Toggle mute anytime to pause audio feeds.</li>
                    <li>Vocal interruptions pause model outputs seamlessly.</li>
                  </ul>
                </div>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
